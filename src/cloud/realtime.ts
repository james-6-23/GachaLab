import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  applyRemoteProfileUpdate,
  getAccessToken,
  getAuthState,
  getSupabaseClient,
  refreshProfile,
} from '@/cloud/client';
import { getCachedRuntimeConfig } from '@/cloud/runtimeConfig';
import { pullRemoteSaveIfNewer, setRealtimeConnectionState } from '@/cloud/sync';

export interface RealtimeGiftEvent {
  type: 'received' | 'updated';
  giftId?: string;
  senderId?: string;
  senderName?: string;
  senderAvatarCardKey?: string | null;
  cardKey?: string;
  cardName?: string;
  cardTier?: number;
  message?: string;
  status?: string;
  pendingCount?: number;
}

const giftListeners = new Set<(event: RealtimeGiftEvent) => void>();

let activeUserId: string | null = null;
let sseSource: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;
let supabaseChannel: RealtimeChannel | null = null;
let stopped = true;

function emitGiftEvent(event: RealtimeGiftEvent): void {
  for (const fn of giftListeners) {
    try {
      fn(event);
    } catch {}
  }
}

export function subscribeRealtimeGifts(listener: (event: RealtimeGiftEvent) => void): () => void {
  giftListeners.add(listener);
  return () => giftListeners.delete(listener);
}

function clearTimers(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

export function stopRealtimeConnection(): void {
  stopped = true;
  activeUserId = null;
  reconnectAttempt = 0;
  clearTimers();

  if (sseSource) {
    try {
      sseSource.close();
    } catch {}
    sseSource = null;
  }

  if (supabaseChannel) {
    const sb = getSupabaseClient();
    try {
      void sb?.removeChannel(supabaseChannel);
    } catch {}
    supabaseChannel = null;
  }

  setRealtimeConnectionState('disconnected', 'none');
}

async function connectSqliteSse(uid: string): Promise<void> {
  if (stopped || activeUserId !== uid) return;
  if (typeof EventSource === 'undefined') {
    setRealtimeConnectionState('disconnected', 'none');
    return;
  }

  clearTimers();
  if (sseSource) {
    try {
      sseSource.close();
    } catch {}
    sseSource = null;
  }

  setRealtimeConnectionState('connecting', 'sse');
  const token = await getAccessToken();
  if (!token || stopped || activeUserId !== uid) {
    setRealtimeConnectionState('disconnected', 'sse');
    return;
  }

  let ticket = '';
  try {
    const res = await fetch('/api/realtime/ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        setRealtimeConnectionState('disconnected', 'sse');
        return;
      }
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    ticket = String(data.ticket ?? '');
  } catch {
    scheduleSqliteReconnect(uid);
    return;
  }

  if (!ticket || stopped || activeUserId !== uid) return;

  const es = new EventSource(`/api/events?ticket=${encodeURIComponent(ticket)}`);
  sseSource = es;

  es.addEventListener('ready', () => {
    reconnectAttempt = 0;
    setRealtimeConnectionState('connected', 'sse');
  });

  es.onopen = () => {
    reconnectAttempt = 0;
    setRealtimeConnectionState('connected', 'sse');
  };

  es.addEventListener('save_updated', (ev) => {
    try {
      const data = JSON.parse((ev as MessageEvent).data || '{}');
      void pullRemoteSaveIfNewer(
        typeof data.revision === 'number' ? data.revision : null,
        typeof data.clientId === 'string' ? data.clientId : null,
      );
    } catch {}
  });

  es.addEventListener('profile_updated', (ev) => {
    try {
      const data = JSON.parse((ev as MessageEvent).data || '{}');
      if (data.user) applyRemoteProfileUpdate(data.user);
    } catch {}
  });

  es.addEventListener('gift_received', (ev) => {
    try {
      const data = JSON.parse((ev as MessageEvent).data || '{}');
      emitGiftEvent({
        type: 'received',
        giftId: data.giftId,
        senderId: data.senderId,
        senderName: data.senderName,
        senderAvatarCardKey: data.senderAvatarCardKey ?? null,
        cardKey: data.cardKey,
        cardName: data.cardName,
        cardTier: typeof data.cardTier === 'number' ? data.cardTier : 0,
        message: data.message,
        pendingCount: typeof data.pendingCount === 'number' ? data.pendingCount : undefined,
      });
    } catch {}
  });

  es.addEventListener('gift_updated', (ev) => {
    try {
      const data = JSON.parse((ev as MessageEvent).data || '{}');
      emitGiftEvent({
        type: 'updated',
        giftId: data.giftId,
        status: data.status,
        pendingCount: typeof data.pendingCount === 'number' ? data.pendingCount : undefined,
      });
    } catch {}
  });

  es.onerror = () => {
    if (sseSource !== es) return;
    try {
      es.close();
    } catch {}
    sseSource = null;
    if (stopped || activeUserId !== uid) return;
    setRealtimeConnectionState('connecting', 'sse');
    scheduleSqliteReconnect(uid);
  };
}

function scheduleSqliteReconnect(uid: string): void {
  if (stopped || activeUserId !== uid) return;
  clearTimers();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setRealtimeConnectionState('disconnected', 'sse');
    return;
  }
  const delays = [1200, 2500, 5000, 10000, 15000];
  const wait = delays[Math.min(reconnectAttempt, delays.length - 1)];
  reconnectAttempt++;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setRealtimeConnectionState('disconnected', 'sse');
      return;
    }
    void connectSqliteSse(uid);
  }, wait);
}

function connectSupabaseRealtime(uid: string): void {
  const sb = getSupabaseClient();
  if (!sb || stopped || activeUserId !== uid) return;

  if (supabaseChannel) {
    try {
      void sb.removeChannel(supabaseChannel);
    } catch {}
    supabaseChannel = null;
  }

  setRealtimeConnectionState('connecting', 'supabase');

  const channel = sb
    .channel(`gachalab-user-${uid}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'player_saves', filter: `user_id=eq.${uid}` },
      (payload) => {
        const rev = Number((payload.new as any)?.revision ?? 0);
        void pullRemoteSaveIfNewer(Number.isFinite(rev) && rev > 0 ? rev : null, null);
      },
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'card_gifts', filter: `recipient_id=eq.${uid}` },
      (payload) => {
        const row = (payload.new as any) ?? {};
        const emitEnriched = async () => {
          let senderName: string | undefined;
          let senderAvatarCardKey: string | null = null;
          if (row.sender_id) {
            try {
              const { data: senderProf } = await sb
                .from('profiles')
                .select('display_name, username, avatar_card_key')
                .eq('id', row.sender_id)
                .maybeSingle();
              if (senderProf) {
                senderName = (senderProf.display_name || senderProf.username) as string;
                senderAvatarCardKey = (senderProf.avatar_card_key as string | null) ?? null;
              }
            } catch {}
          }
          emitGiftEvent({
            type: 'received',
            giftId: row.id,
            senderId: row.sender_id,
            senderName,
            senderAvatarCardKey,
            cardKey: row.card_key,
            cardName: row.card_name,
            cardTier: typeof row.card_tier === 'number' ? row.card_tier : 0,
            message: row.message ?? '',
          });
        };
        void emitEnriched();
      },
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'card_gifts', filter: `recipient_id=eq.${uid}` },
      (payload) => {
        const row = (payload.new as any) ?? {};
        emitGiftEvent({ type: 'updated', giftId: row.id, status: row.status });
      },
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'card_gifts', filter: `sender_id=eq.${uid}` },
      (payload) => {
        const row = (payload.new as any) ?? {};
        emitGiftEvent({ type: 'updated', giftId: row.id, status: row.status });
      },
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${uid}` },
      () => {
        void refreshProfile(uid);
      },
    )
    .subscribe((status) => {
      if (stopped || activeUserId !== uid) return;
      if (status === 'SUBSCRIBED') {
        setRealtimeConnectionState('connected', 'supabase');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        setRealtimeConnectionState('connecting', 'supabase');
      }
    });

  supabaseChannel = channel;
}

let networkListenersBound = false;

function bindNetworkListeners(): void {
  if (networkListenersBound || typeof window === 'undefined') return;
  networkListenersBound = true;
  window.addEventListener('offline', () => {
    clearTimers();
    if (sseSource) {
      try {
        sseSource.close();
      } catch {}
      sseSource = null;
    }
    if (!stopped && activeUserId) {
      const cfg = getCachedRuntimeConfig();
      if (cfg.backend === 'sqlite') setRealtimeConnectionState('disconnected', 'sse');
    }
  });
  window.addEventListener('online', () => {
    if (stopped || !activeUserId) return;
    const cfg = getCachedRuntimeConfig();
    if (cfg.backend === 'sqlite' && !sseSource) {
      reconnectAttempt = 0;
      void connectSqliteSse(activeUserId);
    }
  });
}

export function startRealtimeConnection(): void {
  const cfg = getCachedRuntimeConfig();
  const auth = getAuthState();
  if (cfg.backend === 'none' || !auth.user || auth.profile?.isBanned) {
    stopRealtimeConnection();
    return;
  }

  bindNetworkListeners();
  const uid = auth.user.id;
  if (!stopped && activeUserId === uid && (sseSource || supabaseChannel)) {
    return;
  }

  stopRealtimeConnection();
  stopped = false;
  activeUserId = uid;

  if (cfg.backend === 'sqlite') {
    void connectSqliteSse(uid);
  } else if (cfg.backend === 'supabase') {
    connectSupabaseRealtime(uid);
  }
}
