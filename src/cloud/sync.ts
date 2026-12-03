import type { SaveData } from '@/types/game';
import { computeLeaderboardSnapshot, snapshotToDbRow } from '@/core/leaderboardMetrics';
import {
  isSaveEmpty,
  mergeSaveData,
  savesDifferMeaningfully,
  summarizeSave,
  type SaveSummary,
} from '@/core/saveSync';
import { normalizeSave, replaceSaveData, save, subscribeSave } from '@/core/store';
import { clearCardMetaCache } from '@/core/collections';
import { getAccessToken, getAuthState, getSupabaseClient } from '@/cloud/client';
import { getCachedRuntimeConfig } from '@/cloud/runtimeConfig';

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'error' | 'banned' | 'expired';
export type RealtimeConnectionStatus = 'disconnected' | 'connecting' | 'connected';
export type RealtimeTransport = 'none' | 'sse' | 'supabase';

export interface SyncState {
  status: SyncStatus;
  lastSyncedAt: string | null;
  error: string | null;
  pendingChanges: boolean;
  revision: number | null;
  realtimeStatus: RealtimeConnectionStatus;
  realtimeTransport: RealtimeTransport;
}

export interface SyncConflictInfo {
  localSummary: SaveSummary;
  cloudSummary: SaveSummary;
  cloudUpdatedAt: string | null;
  resolve: (choice: 'cloud' | 'local' | 'merge') => Promise<void>;
}

const CLIENT_INSTANCE_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `cli-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const syncState: SyncState = {
  status: 'idle',
  lastSyncedAt: null,
  error: null,
  pendingChanges: false,
  revision: null,
  realtimeStatus: 'disconnected',
  realtimeTransport: 'none',
};

const syncListeners = new Set<(state: SyncState) => void>();
let conflictHandler: ((conflict: SyncConflictInfo) => void) | null = null;
let reloadUiHandler: (() => void) | null = null;
let busyCheckHandler: (() => boolean) | null = null;

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let syncingInFlight = false;
let pullingRemote = false;
let needsFollowUpSync = false;
let pendingRemotePull = false;
let saveUnsub: (() => void) | null = null;

function emitSyncState(): void {
  const snap = { ...syncState };
  for (const fn of syncListeners) {
    try {
      fn(snap);
    } catch {}
  }
}

export function getClientInstanceId(): string {
  return CLIENT_INSTANCE_ID;
}

export function getSyncState(): SyncState {
  return { ...syncState };
}

export function subscribeSyncState(listener: (state: SyncState) => void): () => void {
  syncListeners.add(listener);
  return () => syncListeners.delete(listener);
}

export function setSyncConflictHandler(handler: (conflict: SyncConflictInfo) => void): void {
  conflictHandler = handler;
}

export function setSyncReloadUiHandler(handler: () => void): void {
  reloadUiHandler = handler;
}

export function setSyncBusyCheckHandler(handler: () => boolean): void {
  busyCheckHandler = handler;
}

export function setRealtimeConnectionState(
  status: RealtimeConnectionStatus,
  transport: RealtimeTransport = syncState.realtimeTransport,
): void {
  if (syncState.realtimeStatus === status && syncState.realtimeTransport === transport) return;
  syncState.realtimeStatus = status;
  syncState.realtimeTransport = transport;
  emitSyncState();
}

export function resetSyncSessionState(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  syncState.status = 'idle';
  syncState.lastSyncedAt = null;
  syncState.error = null;
  syncState.pendingChanges = false;
  syncState.revision = null;
  syncState.realtimeStatus = 'disconnected';
  syncState.realtimeTransport = 'none';
  pendingRemotePull = false;
  conflictPending = false;
  emitSyncState();
}

let conflictPending = false;

export function attachCloudSaveListener(): void {
  if (saveUnsub) return;
  saveUnsub = subscribeSave(() => {
    const auth = getAuthState();
    if (!auth.user || auth.profile?.isBanned || conflictPending) return;
    syncState.pendingChanges = true;
    emitSyncState();
    scheduleDebouncedSync(500);
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && syncState.pendingChanges) {
        void pushCloudStateNow();
      } else if (!document.hidden && getAuthState().user) {
        void pullRemoteSaveIfNewer();
      }
    });
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      if (!getAuthState().user) return;
      if (syncState.pendingChanges) void pushCloudStateNow();
      else void pullRemoteSaveIfNewer();
    });
  }
}

export function scheduleDebouncedSync(delayMs = 500): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void pushCloudStateNow();
  }, delayMs);
}

/**
 * Pushes both `player_saves` and derived `leaderboard_entries` for the signed-in user
 * across either SQLite (`/api/save`) or Supabase backends.
 */
export async function pushCloudStateNow(): Promise<boolean> {
  const cfg = getCachedRuntimeConfig();
  const auth = getAuthState();
  if (cfg.backend === 'none' || !auth.user || conflictPending) return false;

  if (auth.profile?.isBanned) {
    syncState.status = 'banned';
    syncState.error = '账号已被封禁，无法同步';
    emitSyncState();
    return false;
  }

  if (syncingInFlight) {
    needsFollowUpSync = true;
    return false;
  }

  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  syncingInFlight = true;
  syncState.status = 'syncing';
  syncState.error = null;
  emitSyncState();

  try {
    const nowIso = new Date().toISOString();
    const snapshot = computeLeaderboardSnapshot(save);

    if (cfg.backend === 'sqlite') {
      const token = await getAccessToken();
      if (!token) {
        syncState.status = 'error';
        syncState.error = '登录会话已失效，请重新登录';
        emitSyncState();
        return false;
      }
      const res = await fetch('/api/save', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          saveData: save,
          clientUpdatedAt: nowIso,
          clientId: CLIENT_INSTANCE_ID,
          snapshot,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          syncState.status = 'expired';
          syncState.error = payload.error || '登录会话已失效，请重新登录';
        } else if (res.status === 403) {
          syncState.status = 'banned';
          syncState.error = payload.error || '账号受限，无法同步';
        } else {
          syncState.status = 'error';
          syncState.error = payload.error || '同步失败';
        }
        emitSyncState();
        return false;
      }
      syncState.status = 'synced';
      syncState.lastSyncedAt = payload.updatedAt ?? nowIso;
      if (typeof payload.revision === 'number') syncState.revision = payload.revision;
      syncState.pendingChanges = false;
      syncState.error = null;
      emitSyncState();
      return true;
    }

    const sb = getSupabaseClient();
    if (!sb) return false;

    const uid = auth.user.id;
    const lbRow = snapshotToDbRow(uid, snapshot);

    const [saveRes, lbRes] = await Promise.all([
      sb
        .from('player_saves')
        .upsert(
          {
            user_id: uid,
            save_data: save,
            save_version: 2,
            client_updated_at: nowIso,
          },
          { onConflict: 'user_id' },
        )
        .select('revision, updated_at')
        .maybeSingle(),
      sb.from('leaderboard_entries').upsert(lbRow, { onConflict: 'user_id' }),
    ]);

    const firstError = saveRes.error ?? lbRes.error;
    if (firstError) {
      const msg = firstError.message || '同步失败';
      syncState.status = /row-level security|permission|policy/i.test(msg) ? 'banned' : 'error';
      syncState.error =
        syncState.status === 'banned'
          ? '同步被拒绝（账号可能已被封禁或会话过期）'
          : `同步失败：${msg}`;
      emitSyncState();
      return false;
    }

    syncState.status = 'synced';
    syncState.lastSyncedAt = (saveRes.data?.updated_at as string | undefined) ?? nowIso;
    if (typeof saveRes.data?.revision === 'number') {
      syncState.revision = saveRes.data.revision;
    }
    syncState.pendingChanges = false;
    syncState.error = null;
    emitSyncState();
    return true;
  } catch (err) {
    syncState.status = 'error';
    syncState.error = `网络异常：${(err as Error).message || '请稍后重试'}`;
    emitSyncState();
    return false;
  } finally {
    syncingInFlight = false;
    if (needsFollowUpSync) {
      needsFollowUpSync = false;
      scheduleDebouncedSync(450);
    } else if (pendingRemotePull) {
      pendingRemotePull = false;
      void pullRemoteSaveIfNewer();
    }
  }
}

function applyLoadedSave(next: SaveData): void {
  clearCardMetaCache();
  replaceSaveData(next, { silent: true });
  reloadUiHandler?.();
}

async function fetchRemoteSave(): Promise<
  { saveData: unknown; revision: number | null; updatedAt: string | null } | { error: string }
> {
  const cfg = getCachedRuntimeConfig();
  const auth = getAuthState();
  if (!auth.user) return { saveData: null, revision: null, updatedAt: null };

  if (cfg.backend === 'sqlite') {
    const token = await getAccessToken();
    if (!token) return { error: '登录会话已失效' };
    const res = await fetch('/api/save', {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) return { error: payload.error || '读取云端存档失败' };
    return {
      saveData: payload.save?.saveData ?? null,
      revision: typeof payload.save?.revision === 'number' ? payload.save.revision : null,
      updatedAt: (payload.save?.updatedAt as string | null) ?? null,
    };
  }

  const sb = getSupabaseClient();
  if (!sb) return { error: '未连接云端数据库' };
  const { data: row, error } = await sb
    .from('player_saves')
    .select('save_data, revision, updated_at')
    .eq('user_id', auth.user.id)
    .maybeSingle();

  if (error) return { error: `读取云端存档失败：${error.message}` };
  return {
    saveData: row?.save_data ?? null,
    revision: typeof row?.revision === 'number' ? row.revision : null,
    updatedAt: (row?.updated_at as string | null) ?? null,
  };
}

/**
 * Pulls remote cloud save when another device/tab broadcasts a newer revision,
 * safely merging progress without disrupting active pack-opening animations.
 */
export async function pullRemoteSaveIfNewer(
  incomingRevision?: number | null,
  originClientId?: string | null,
): Promise<boolean> {
  const cfg = getCachedRuntimeConfig();
  const auth = getAuthState();
  if (cfg.backend === 'none' || !auth.user || auth.profile?.isBanned) return false;

  // Ignore echoes generated by this exact browser tab
  if (originClientId && originClientId === CLIENT_INSTANCE_ID) return false;
  if (
    typeof incomingRevision === 'number' &&
    typeof syncState.revision === 'number' &&
    incomingRevision <= syncState.revision
  ) {
    return false;
  }

  if (syncingInFlight || pullingRemote) {
    pendingRemotePull = true;
    return false;
  }

  // Defer live pull while a pack reveal animation is mid-flight
  if (busyCheckHandler?.()) {
    setTimeout(() => {
      void pullRemoteSaveIfNewer(incomingRevision, originClientId);
    }, 900);
    return false;
  }

  pullingRemote = true;
  try {
    const remote = await fetchRemoteSave();
    if ('error' in remote || !remote.saveData) return false;
    if (
      typeof remote.revision === 'number' &&
      typeof syncState.revision === 'number' &&
      remote.revision <= syncState.revision
    ) {
      return false;
    }

    const parsedCloud = normalizeSave(remote.saveData)?.save ?? null;
    if (!parsedCloud) return false;

    const differs = savesDifferMeaningfully(save, parsedCloud);
    if (typeof remote.revision === 'number') syncState.revision = remote.revision;
    if (remote.updatedAt) syncState.lastSyncedAt = remote.updatedAt;

    if (!differs) {
      syncState.status = 'synced';
      emitSyncState();
      return false;
    }

    const merged = mergeSaveData(save, parsedCloud);
    applyLoadedSave(merged);
    syncState.status = 'synced';
    syncState.pendingChanges = false;
    emitSyncState();
    return true;
  } catch {
    return false;
  } finally {
    pullingRemote = false;
  }
}

/**
 * Reconciles local save with cloud save immediately after login or session restoration.
 */
export async function reconcileOnSignIn(opts?: { autoMergeIfSilent?: boolean }): Promise<void> {
  const cfg = getCachedRuntimeConfig();
  const auth = getAuthState();
  if (cfg.backend === 'none' || !auth.user) return;

  syncState.status = 'syncing';
  syncState.error = null;
  emitSyncState();

  try {
    const remote = await fetchRemoteSave();
    if ('error' in remote) {
      syncState.status = 'error';
      syncState.error = remote.error;
      emitSyncState();
      return;
    }

    if (typeof remote.revision === 'number') syncState.revision = remote.revision;

    const parsedCloud = remote.saveData ? normalizeSave(remote.saveData)?.save ?? null : null;
    const localEmpty = isSaveEmpty(save);
    const cloudEmpty = isSaveEmpty(parsedCloud);

    if (cloudEmpty) {
      await pushCloudStateNow();
      return;
    }

    if (parsedCloud && localEmpty) {
      applyLoadedSave(parsedCloud);
      syncState.status = 'synced';
      syncState.lastSyncedAt = remote.updatedAt ?? new Date().toISOString();
      syncState.pendingChanges = false;
      emitSyncState();
      return;
    }

    if (parsedCloud && !savesDifferMeaningfully(save, parsedCloud)) {
      syncState.status = 'synced';
      syncState.lastSyncedAt = remote.updatedAt ?? new Date().toISOString();
      syncState.pendingChanges = false;
      emitSyncState();
      return;
    }

    if (parsedCloud) {
      if (opts?.autoMergeIfSilent || !conflictHandler) {
        const merged = mergeSaveData(save, parsedCloud);
        applyLoadedSave(merged);
        await pushCloudStateNow();
        return;
      }

      const localSnap = structuredClone(save);
      const cloudSnap = parsedCloud;
      conflictPending = true;
      syncState.status = 'idle';
      emitSyncState();

      conflictHandler({
        localSummary: summarizeSave(localSnap),
        cloudSummary: summarizeSave(cloudSnap),
        cloudUpdatedAt: remote.updatedAt,
        resolve: async (choice) => {
          conflictPending = false;
          if (choice === 'cloud') {
            applyLoadedSave(cloudSnap);
            await pushCloudStateNow();
          } else if (choice === 'local') {
            await pushCloudStateNow();
          } else {
            const merged = mergeSaveData(localSnap, cloudSnap);
            applyLoadedSave(merged);
            await pushCloudStateNow();
          }
        },
      });
    }
  } catch (err) {
    syncState.status = 'error';
    syncState.error = `同步检查失败：${(err as Error).message || ''}`;
    emitSyncState();
  }
}
