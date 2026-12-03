import { getLang, tr } from '@/core/i18n';
import { loadPerson, nameOf, safe, validKey } from '@/core/person';
import { renderPixelAvatarSvg } from '@/core/pixelAvatar';
import { number } from '@/core/rng';
import { isGifted, isNamesakeCard, loadCollectedPerson, save, storeSave } from '@/core/store';
import { RARITIES } from '@/data/abilities';
import { applyWish } from '@/data/wishes';
import { getAuthState } from '@/cloud/client';
import { subscribeRealtimeGifts, type RealtimeGiftEvent } from '@/cloud/realtime';
import { getCachedRuntimeConfig } from '@/cloud/runtimeConfig';
import {
  cancelCardGift,
  claimCardGift,
  declineCardGift,
  fetchGiftInbox,
  searchPlayers,
  sendCardGift,
  type GiftInboxPayload,
  type GiftItem,
  type PublicPlayerSummary,
} from '@/cloud/socialApi';
import { getSyncState, pushCloudStateNow } from '@/cloud/sync';
import { sfx } from '@/render/audio';
import { icon } from '@/render/icons';
import { portrait } from '@/render/pixelPortrait';
import { app, byId } from '@/ui/appContext';
import { renderPerson } from '@/ui/cardView';
import { getDialog, openDialog } from '@/ui/dialog';
import { playGiftClaimCeremony } from '@/ui/giftCeremony';
import { trNode } from '@/ui/i18nDom';
import { counters } from '@/ui/views';

type InboxTab = 'pending' | 'claimed' | 'sent';

let inboxData: GiftInboxPayload | null = null;
let inboxTab: InboxTab = 'pending';
let inboxLoading = false;
let inboxError = '';
let inboxActionMsg = '';
let inboxActionErr = false;
let busyGiftId: string | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

// Send-specific-card-to-friend modal state
let sendCardKey: string | null = null;
let sendSearch = '';
let sendPlayers: PublicPlayerSummary[] = [];
let sendSelectedUserId: string | null = null;
let sendMsg = '';
let sendBusy = false;
let sendStatus = '';
let sendStatusErr = false;

function formatRelativeTime(iso: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  return new Date(ts).toLocaleDateString();
}

export function getPendingGiftCount(): number {
  return inboxData?.quota.pendingCount ?? inboxData?.pending.length ?? 0;
}

export function renderInboxButton(): void {
  const btn = document.getElementById('inboxButton');
  const badge = document.getElementById('inboxBadge');
  if (!btn || !badge) return;
  const cfg = getCachedRuntimeConfig();
  const auth = getAuthState();
  if (!cfg.features.social || !auth.user) {
    btn.hidden = true;
    return;
  }
  btn.hidden = false;
  const pending = getPendingGiftCount();
  badge.hidden = pending <= 0;
  badge.textContent = pending > 99 ? '99+' : String(pending);
  btn.classList.toggle('has-unread', pending > 0);
  btn.setAttribute('aria-label', pending > 0 ? `收件箱（${pending} 份待领取赠卡）` : '收件箱');
}

function hideGiftToast(): void {
  const wrap = document.getElementById('giftToastWrap');
  const toast = document.getElementById('giftToast');
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  wrap?.classList.remove('is-show');
  toast?.classList.remove('is-show');
  if (wrap) wrap.hidden = true;
}

function showGiftArrivalToast(ev: RealtimeGiftEvent): void {
  const wrap = document.getElementById('giftToastWrap');
  const toast = document.getElementById('giftToast');
  if (!wrap || !toast) return;
  if (toastTimer) clearTimeout(toastTimer);

  const tier = Math.max(0, Math.min(4, ev.cardTier ?? 0));
  const grade = RARITIES[tier]?.key ?? 'N';
  const senderLabel = ev.senderName || '好友';
  const cardLabel = ev.cardName || '新图鉴卡片';

  wrap.className = `gift-toast-wrap tier-${grade} is-show`;
  toast.className = `gift-toast tier-${grade} is-show`;
  toast.innerHTML = `
    <span class="px-avatar-frame px-avatar-frame--sm">${renderPixelAvatarSvg(ev.senderAvatarCardKey ?? null, senderLabel, { alt: senderLabel })}</span>
    <span class="gt-copy">
      <strong>收到新赠卡！</strong>
      <small>${safe(senderLabel)} 送来 <span class="rarity ${grade}">${grade}</span> <b>${safe(cardLabel)}</b> · 点击拆封</small>
    </span>
    <span class="gt-cta">前往 ›</span>
  `;
  if (getLang() !== 'zh') trNode(wrap);
  wrap.hidden = false;
  sfx('giftArrive');

  toastTimer = setTimeout(() => {
    wrap.classList.remove('is-show');
    toast.classList.remove('is-show');
    setTimeout(() => {
      if (!wrap.classList.contains('is-show')) wrap.hidden = true;
    }, 260);
  }, 6500);
}

function addClaimedCardToLocalSave(gift: GiftItem): boolean {
  if (!validKey(gift.cardKey)) return false;
  if (save.keys.includes(gift.cardKey)) return false;

  const base = loadPerson(gift.cardKey);
  const person = gift.cardWish ? applyWish(base, gift.cardWish) : base;
  save.keys.push(gift.cardKey);
  if (gift.cardWish && gift.cardWish !== base.wishId) {
    save.cardWishes[gift.cardKey] = gift.cardWish;
  }
  (save.gifted ??= []).push(gift.cardKey);
  save.trophy.n.gifts = (save.trophy.n.gifts ?? 0) + 1;
  app.hooks.addCharge([person.tier]);
  storeSave();
  counters();
  app.hooks.renderLevel();
  if (app.screen === 'binder') app.hooks.renderBinder();
  return true;
}

function statusPillHtml(status: GiftItem['status']): string {
  if (status === 'pending') return '<span class="ib-status is-pending">待领取</span>';
  if (status === 'claimed') return '<span class="ib-status is-claimed">已领取</span>';
  if (status === 'declined') return '<span class="ib-status is-declined">已婉拒</span>';
  return '<span class="ib-status is-cancelled">已撤回</span>';
}

function renderGiftCardItem(gift: GiftItem, mode: InboxTab): string {
  const grade = RARITIES[Math.max(0, Math.min(4, gift.cardTier))]?.key ?? 'N';
  const otherId = mode === 'sent' ? gift.recipientId : gift.senderId;
  const otherName = mode === 'sent' ? gift.recipientDisplayName : gift.senderDisplayName;
  const otherHandle = mode === 'sent' ? gift.recipientUsername : gift.senderUsername;
  const otherAvatar = mode === 'sent' ? gift.recipientAvatarCardKey : gift.senderAvatarCardKey;
  const alreadyOwned = save.keys.includes(gift.cardKey);
  const receiveQuota = inboxData?.quota;
  const receiveFull = receiveQuota ? receiveQuota.receivedToday >= receiveQuota.receiveLimit : false;
  const isBusy = busyGiftId === gift.id;

  let actionsHtml = '';
  if (mode === 'pending') {
    if (alreadyOwned) {
      actionsHtml = `<div class="ib-item-actions">
        <span class="ib-warn-chip">你的图鉴已拥有此卡</span>
        <button type="button" class="cloud-btn" data-ib-decline="${safe(gift.id)}" ${isBusy ? 'disabled' : ''}>婉拒并返还对方额度</button>
      </div>`;
    } else {
      actionsHtml = `<div class="ib-item-actions">
        <button type="button" class="cloud-submit-btn ib-claim-btn" data-ib-claim="${safe(gift.id)}" ${receiveFull || isBusy ? 'disabled' : ''}>
          ${icon('gift')}<span>${isBusy ? '拆封中…' : receiveFull ? '今日领取次数已满' : '拆封领取'}</span>
        </button>
        <button type="button" class="cloud-btn" data-ib-decline="${safe(gift.id)}" ${isBusy ? 'disabled' : ''}>婉拒</button>
      </div>`;
    }
  } else if (mode === 'claimed') {
    if (gift.status === 'claimed') {
      actionsHtml = `<div class="ib-item-actions">
        ${statusPillHtml(gift.status)}
        ${
          alreadyOwned
            ? `<button type="button" class="cloud-btn" data-ib-view-card="${safe(gift.cardKey)}">查看卡片</button>`
            : `<button type="button" class="cloud-btn cloud-btn--primary" data-ib-recover="${safe(gift.id)}">补入本地图鉴</button>`
        }
      </div>`;
    } else {
      actionsHtml = `<div class="ib-item-actions">${statusPillHtml(gift.status)}</div>`;
    }
  } else {
    actionsHtml = `<div class="ib-item-actions">
      ${statusPillHtml(gift.status)}
      ${
        gift.status === 'pending'
          ? `<button type="button" class="cloud-btn" data-ib-cancel="${safe(gift.id)}" ${isBusy ? 'disabled' : ''}>撤回赠礼</button>`
          : ''
      }
    </div>`;
  }

  return `<article class="ib-gift-card rarity-frame ${grade}">
    <div class="ib-card-top">
      <button type="button" class="ib-person-btn" data-ib-open-player="${safe(otherId)}" title="查看对方档案">
        <span class="px-avatar-frame px-avatar-frame--sm">${renderPixelAvatarSvg(otherAvatar, otherHandle, { alt: otherName })}</span>
        <span class="ib-person-copy">
          <strong>${mode === 'sent' ? `送给 ${safe(otherName)}` : `来自 ${safe(otherName)}`}</strong>
          <small>@${safe(otherHandle)} · ${safe(formatRelativeTime(gift.resolvedAt || gift.createdAt))}</small>
        </span>
      </button>
      <div class="ib-card-pill">
        <span class="rarity ${grade}">${grade}</span>
        <strong>${safe(gift.cardName)}</strong>
        <em>${number(gift.cardScore)}分</em>
      </div>
    </div>
    ${gift.message ? `<p class="ib-message">「${safe(gift.message)}」</p>` : ''}
    ${actionsHtml}
  </article>`;
}

function renderInboxDialog(): void {
  const cfg = getCachedRuntimeConfig();
  const quota = inboxData?.quota ?? {
    day: '',
    sentToday: 0,
    sendLimit: cfg.social.dailySendLimit,
    receivedToday: 0,
    receiveLimit: cfg.social.dailyReceiveLimit,
    pendingCount: 0,
  };
  const pendingList = inboxData?.pending ?? [];
  const claimedList = inboxData?.claimed ?? [];
  const sentList = inboxData?.sent ?? [];
  const activeList = inboxTab === 'pending' ? pendingList : inboxTab === 'claimed' ? claimedList : sentList;

  const recvPct = Math.min(100, Math.round((quota.receivedToday / Math.max(1, quota.receiveLimit)) * 100));
  const sendPct = Math.min(100, Math.round((quota.sentToday / Math.max(1, quota.sendLimit)) * 100));

  const html = `<div class="inbox-modal" data-inbox-modal>
    <aside class="ib-col ib-col--left">
      <div class="ib-quota-card">
        <h4>今日赠收额度 <small>(UTC 0点刷新)</small></h4>
        <div class="ib-meter">
          <div class="ib-meter-head"><span>今日领取</span><b>${quota.receivedToday} / ${quota.receiveLimit}</b></div>
          <div class="ib-meter-bar"><i style="width:${recvPct}%"></i></div>
        </div>
        <div class="ib-meter">
          <div class="ib-meter-head"><span>今日赠送</span><b>${quota.sentToday} / ${quota.sendLimit}</b></div>
          <div class="ib-meter-bar is-send"><i style="width:${sendPct}%"></i></div>
        </div>
      </div>

      <nav class="ib-nav" role="tablist" aria-label="收件箱分类">
        <button type="button" role="tab" class="ib-nav-btn" data-ib-tab="pending" aria-selected="${inboxTab === 'pending'}">
          <span>📬 待领取赠礼</span>
          ${pendingList.length > 0 ? `<em class="ib-nav-badge">${number(pendingList.length)}</em>` : ''}
        </button>
        <button type="button" role="tab" class="ib-nav-btn" data-ib-tab="claimed" aria-selected="${inboxTab === 'claimed'}">
          <span>📜 收礼记录</span>
          <small>${number(claimedList.length)}</small>
        </button>
        <button type="button" role="tab" class="ib-nav-btn" data-ib-tab="sent" aria-selected="${inboxTab === 'sent'}">
          <span>🎁 我送出的</span>
          <small>${number(sentList.length)}</small>
        </button>
      </nav>

      <div class="ib-left-foot">
        <button type="button" class="cloud-btn cloud-btn--primary" data-ib-refresh ${inboxLoading ? 'disabled' : ''}>${icon('refresh')}<span>刷新收件箱</span></button>
        <button type="button" class="cloud-btn" data-ib-go-leaderboard>🏆 去排行榜找好友赠卡</button>
      </div>
    </aside>

    <section class="ib-col ib-col--right">
      ${inboxActionMsg ? `<p class="cloud-msg ib-banner-msg${inboxActionErr ? ' is-error' : ' is-ok'}" role="status">${safe(inboxActionMsg)}</p>` : ''}
      ${
        inboxLoading && !inboxData
          ? `<div class="pp-loading"><div class="lb-skel-card"></div><p>正在加载收件箱…</p></div>`
          : inboxError
            ? `<div class="pp-empty-box is-error"><p>${safe(inboxError)}</p><button type="button" class="cloud-btn cloud-btn--primary" data-ib-refresh>重新加载</button></div>`
            : activeList.length === 0
              ? `<div class="ib-empty-state">
                  <div class="ib-empty-ico">${icon('mail')}</div>
                  <strong>${
                    inboxTab === 'pending'
                      ? '暂无待领取的赠卡'
                      : inboxTab === 'claimed'
                        ? '还没有领取记录'
                        : '还没有送出过卡片'
                  }</strong>
                  <p>${
                    inboxTab === 'pending'
                      ? '当其他玩家向你赠送图鉴时，会实时推送到这里并弹窗提醒。'
                      : '点击排行榜或搜索其他史官，互相浏览图鉴并赠送彼此缺少的人物卡片吧！'
                  }</p>
                </div>`
              : `<div class="ib-list">${activeList.map((g) => renderGiftCardItem(g, inboxTab)).join('')}</div>`
      }
    </section>
  </div>`;

  openDialog('史官收件箱', html, null, {
    size: 'wide',
    kind: 'inbox',
    headerExtra: `<span class="dialog-head-pill">待领 ${number(pendingList.length)} · 剩余可领 ${Math.max(0, quota.receiveLimit - quota.receivedToday)}/${quota.receiveLimit}</span>`,
  });
  if (getLang() !== 'zh') trNode(byId('dialogBody'));
}

export async function refreshInboxState(opts?: { silent?: boolean }): Promise<void> {
  const cfg = getCachedRuntimeConfig();
  const auth = getAuthState();
  if (!cfg.features.social || !auth.user) {
    inboxData = null;
    renderInboxButton();
    return;
  }

  inboxLoading = true;
  if (!opts?.silent && getDialog().open && document.querySelector('[data-inbox-modal]')) {
    renderInboxDialog();
  }
  const res = await fetchGiftInbox();
  inboxLoading = false;
  if (res.error) {
    inboxError = res.error;
  } else if (res.data) {
    inboxError = '';
    inboxData = res.data;
  }
  renderInboxButton();
  if (getDialog().open && document.querySelector('[data-inbox-modal]')) {
    renderInboxDialog();
  }
}

export async function openInbox(initialTab: InboxTab = 'pending'): Promise<void> {
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.social || !getAuthState().user) return;
  if (app.opening || app.batchOpening || app.chestBusy) return;
  inboxTab = initialTab;
  inboxActionMsg = '';
  inboxActionErr = false;
  if (!inboxData) inboxLoading = true;
  sfx('nav');
  renderInboxDialog();
  await refreshInboxState({ silent: true });
}

/* ---------- Send specific card from Card Detail to any player ---------- */

let sendPlayersLoading = false;
let sendSearchError = '';
let sendSearchSeq = 0;

function renderSendPlayerListInner(): string {
  if (sendPlayersLoading) {
    return `<div class="pp-loading"><div class="lb-skel-card"></div><p>正在搜索史官列表…</p></div>`;
  }
  if (sendSearchError) {
    return `<div class="pp-empty-box is-error">${safe(sendSearchError)}</div>`;
  }
  const auth = getAuthState();
  const visiblePlayers = sendPlayers.filter((p) => p.userId !== auth.user?.id);
  if (visiblePlayers.length === 0) {
    return `<div class="pp-empty-box">未找到其他玩家</div>`;
  }
  return visiblePlayers
    .map((p) => {
      const isSel = p.userId === sendSelectedUserId;
      return `<button type="button" class="sf-player-row${isSel ? ' is-selected' : ''}${!p.acceptGifts ? ' is-locked' : ''}" data-sf-pick-user="${safe(p.userId)}" data-sf-user-name="${safe(p.displayName)}" ${!p.acceptGifts ? 'disabled' : ''}>
        <span class="px-avatar-frame px-avatar-frame--sm">${renderPixelAvatarSvg(p.avatarCardKey, p.username, { alt: p.displayName })}</span>
        <span class="sf-player-copy">
          <strong>${safe(p.displayName)} <small>@${safe(p.username)}</small></strong>
          <span>Lv.${number(p.level)} · ${number(p.totalCards)} 卡${p.bio ? ` · ${safe(p.bio)}` : ''}</span>
        </span>
        ${!p.acceptGifts ? '<span class="pp-tag-owned">拒收赠卡</span>' : isSel ? '<span class="pp-tag-selected">✓ 已选</span>' : '<span class="sf-pick-hint">选择</span>'}
      </button>`;
    })
    .join('');
}

function renderSendCardModal(): void {
  if (!sendCardKey || !validKey(sendCardKey)) return;
  const person = loadCollectedPerson(sendCardKey);
  const grade = RARITIES[person.tier]?.key ?? 'N';
  const cardDisplay = nameOf(person, save.nameOverrides);
  const auth = getAuthState();
  const cfg = getCachedRuntimeConfig();
  const sendLimit = inboxData?.quota.sendLimit ?? cfg.social.dailySendLimit;
  const sentToday = inboxData?.quota.sentToday ?? 0;
  const remaining = Math.max(0, sendLimit - sentToday);

  const visiblePlayers = sendPlayers.filter((p) => p.userId !== auth.user?.id);
  const selectedPlayer = visiblePlayers.find((p) => p.userId === sendSelectedUserId) ?? null;

  const html = `<div class="send-friend-modal" data-send-friend-modal>
    <aside class="sf-col sf-col--left">
      <div class="sf-card-preview rarity-frame ${grade}">
        <div class="sf-portrait-box"><canvas width="280" height="156" id="sfCardCanvas" aria-hidden="true"></canvas></div>
        <div class="sf-card-meta">
          <span class="rarity ${grade}">${grade}</span>
          <strong>${safe(cardDisplay)}</strong>
          <small>${safe(person.nation || person.place)} · 综合评分 ${person.score}</small>
        </div>
      </div>
      <p class="sf-rule-note">拓片分享模式：送出后你仍保留原卡，对方可在收件箱拆封领取。</p>
      <div class="pp-quota-pill${remaining === 0 ? ' is-full' : ''}">今日剩余赠送 <b>${remaining}/${sendLimit}</b></div>
    </aside>

    <section class="sf-col sf-col--right">
      <div class="pp-search-box">
        ${icon('search')}
        <input type="search" id="sfPlayerSearch" value="${safe(sendSearch)}" aria-label="搜索好友" placeholder="输入好友昵称或 @用户名 搜索…" autocomplete="off">
      </div>

      <div class="sf-player-list" id="sfPlayerList">
        ${renderSendPlayerListInner()}
      </div>

      <div class="pp-gift-compose">
        <div class="pp-compose-row">
          <input type="text" id="sfGiftMsg" maxlength="80" value="${safe(sendMsg)}" aria-label="给好友的寄语" placeholder="可选：给好友留一句寄语（最多 80 字）">
          <button type="button" class="cloud-submit-btn pp-send-btn" id="sfSubmitBtn" data-sf-submit ${!selectedPlayer || remaining === 0 || sendBusy ? 'disabled' : ''}>
            ${icon('send')}<span>${sendBusy ? '发送中…' : selectedPlayer ? `送给 ${safe(selectedPlayer.displayName)}` : '请选择好友'}</span>
          </button>
        </div>
        ${sendStatus ? `<p class="cloud-msg${sendStatusErr ? ' is-error' : ' is-ok'}" id="sfStatusMsg" role="status">${safe(sendStatus)}</p>` : '<p class="cloud-msg" id="sfStatusMsg" role="status" hidden></p>'}
      </div>
    </section>
  </div>`;

  openDialog('赠送图鉴给好友', html, null, {
    size: 'wide',
    kind: 'send-friend',
    headerExtra: `<span class="dialog-head-pill">${safe(cardDisplay)}</span>`,
  });
  if (getLang() !== 'zh') trNode(byId('dialogBody'));
  requestAnimationFrame(() => {
    const canvas = document.getElementById('sfCardCanvas') as HTMLCanvasElement | null;
    if (canvas) portrait(canvas, person);
  });
}

export async function openSendCardToFriend(cardKey: string): Promise<void> {
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.social || !getAuthState().user) return;
  if (!validKey(cardKey) || isGifted(cardKey) || isNamesakeCard(cardKey)) return;

  const seq = ++sendSearchSeq;
  sendCardKey = cardKey;
  sendSearch = '';
  sendPlayers = [];
  sendPlayersLoading = true;
  sendSearchError = '';
  sendSelectedUserId = null;
  sendMsg = '';
  sendBusy = false;
  sendStatus = '';
  sendStatusErr = false;

  sfx('nav');
  renderSendCardModal();

  const [playersRes, inboxRes] = await Promise.all([searchPlayers('', 24), fetchGiftInbox()]);
  if (seq !== sendSearchSeq) return;
  sendPlayersLoading = false;
  sendPlayers = playersRes.players;
  sendSearchError = playersRes.error ?? '';
  if (inboxRes.data) {
    inboxData = inboxRes.data;
    renderInboxButton();
  }
  if (getDialog().open && document.querySelector('[data-send-friend-modal]')) {
    const listEl = document.getElementById('sfPlayerList');
    if (listEl) {
      listEl.innerHTML = renderSendPlayerListInner();
      if (getLang() !== 'zh') trNode(listEl);
    }
  }
}

export function bindInboxEvents(): void {
  app.hooks.openInbox = (tab = 'pending') => {
    void openInbox(tab);
  };
  app.hooks.openSendCardToFriend = (key) => {
    void openSendCardToFriend(key);
  };
  app.hooks.refreshInboxState = () => {
    void refreshInboxState({ silent: true });
  };
  app.hooks.getPendingGiftCount = getPendingGiftCount;

  document.getElementById('inboxButton')?.addEventListener('click', () => {
    void openInbox('pending');
  });

  document.getElementById('giftToast')?.addEventListener('click', () => {
    if (app.opening || app.batchOpening || app.chestBusy) return;
    hideGiftToast();
    void openInbox('pending');
  });

  document.getElementById('giftToastClose')?.addEventListener('click', (event) => {
    event.stopPropagation();
    sfx('tick');
    hideGiftToast();
  });

  document.addEventListener('langchange', renderInboxButton);

  subscribeRealtimeGifts((ev) => {
    if (ev.type === 'received') {
      showGiftArrivalToast(ev);
    }
    void refreshInboxState({ silent: true });
  });

  const dialogBody = byId('dialogBody');

  dialogBody.addEventListener('click', async (event) => {
    const target = event.target as Element;

    /* ---- Inbox Modal Events ---- */
    if (target.closest('[data-inbox-modal]')) {
      const tabBtn = target.closest<HTMLElement>('[data-ib-tab]');
      if (tabBtn) {
        const next = tabBtn.dataset.ibTab as InboxTab;
        if (next && next !== inboxTab) {
          sfx('tick');
          inboxTab = next;
          inboxActionMsg = '';
          renderInboxDialog();
        }
        return;
      }

      if (target.closest('[data-ib-refresh]')) {
        sfx('tick');
        await refreshInboxState();
        return;
      }

      if (target.closest('[data-ib-go-leaderboard]')) {
        sfx('nav');
        getDialog().close();
        app.hooks.showLeaderboard();
        return;
      }

      const playerBtn = target.closest<HTMLElement>('[data-ib-open-player]');
      if (playerBtn?.dataset.ibOpenPlayer) {
        app.hooks.openPlayerProfile(playerBtn.dataset.ibOpenPlayer);
        return;
      }

      const viewCardBtn = target.closest<HTMLElement>('[data-ib-view-card]');
      if (viewCardBtn?.dataset.ibViewCard && validKey(viewCardBtn.dataset.ibViewCard)) {
        sfx('flip');
        const key = viewCardBtn.dataset.ibViewCard;
        getDialog().close();
        renderPerson(loadCollectedPerson(key), 'binder');
        return;
      }

      const recoverBtn = target.closest<HTMLElement>('[data-ib-recover]');
      if (recoverBtn?.dataset.ibRecover) {
        const gift = inboxData?.claimed.find((g) => g.id === recoverBtn.dataset.ibRecover);
        if (gift) {
          addClaimedCardToLocalSave(gift);
          void pushCloudStateNow();
          sfx('giftArrive');
          inboxActionMsg = `已将「${gift.cardName}」补入你的图鉴 ✓`;
          inboxActionErr = false;
          renderInboxDialog();
        }
        return;
      }

      const claimBtn = target.closest<HTMLButtonElement>('[data-ib-claim]');
      if (claimBtn && !claimBtn.disabled && !busyGiftId) {
        const giftId = claimBtn.dataset.ibClaim!;
        busyGiftId = giftId;
        inboxActionMsg = '';
        renderInboxDialog();

        // Sync local save first so server duplicate check is accurate
        if (getSyncState().pendingChanges) {
          await pushCloudStateNow();
        }

        const res = await claimCardGift(giftId);
        busyGiftId = null;
        if (!res.ok) {
          sfx('softDeny');
          inboxActionMsg = tr(res.error);
          inboxActionErr = true;
          renderInboxDialog();
          return;
        }

        const claimedGift = res.gift;
        getDialog().close();
        addClaimedCardToLocalSave(claimedGift);
        void pushCloudStateNow();
        void refreshInboxState({ silent: true });

        const person = loadCollectedPerson(claimedGift.cardKey);
        playGiftClaimCeremony({
          person,
          senderName: claimedGift.senderDisplayName,
          senderAvatarKey: claimedGift.senderAvatarCardKey,
          message: claimedGift.message,
        });
        return;
      }

      const declineBtn = target.closest<HTMLButtonElement>('[data-ib-decline]');
      if (declineBtn && !declineBtn.disabled && !busyGiftId) {
        const giftId = declineBtn.dataset.ibDecline!;
        busyGiftId = giftId;
        renderInboxDialog();
        const res = await declineCardGift(giftId);
        busyGiftId = null;
        if (res.ok) {
          sfx('tick');
          inboxActionMsg = '已婉拒该赠礼，发送额度已退还给对方';
          inboxActionErr = false;
          await refreshInboxState({ silent: true });
        } else {
          sfx('softDeny');
          inboxActionMsg = tr(res.error);
          inboxActionErr = true;
        }
        renderInboxDialog();
        return;
      }

      const cancelBtn = target.closest<HTMLButtonElement>('[data-ib-cancel]');
      if (cancelBtn && !cancelBtn.disabled && !busyGiftId) {
        const giftId = cancelBtn.dataset.ibCancel!;
        busyGiftId = giftId;
        renderInboxDialog();
        const res = await cancelCardGift(giftId);
        busyGiftId = null;
        if (res.ok) {
          sfx('tick');
          inboxActionMsg = '已撤回该赠礼，今日发送额度已返还';
          inboxActionErr = false;
          await refreshInboxState({ silent: true });
        } else {
          sfx('softDeny');
          inboxActionMsg = tr(res.error);
          inboxActionErr = true;
        }
        renderInboxDialog();
        return;
      }
    }

    /* ---- Send-Card-To-Friend Modal Events ---- */
    if (target.closest('[data-send-friend-modal]')) {
      const pickUser = target.closest<HTMLButtonElement>('[data-sf-pick-user]');
      if (pickUser && !pickUser.disabled) {
        sfx('tick');
        sendSelectedUserId = pickUser.dataset.sfPickUser ?? null;
        sendStatus = '';
        const listEl = document.getElementById('sfPlayerList');
        listEl?.querySelectorAll<HTMLButtonElement>('[data-sf-pick-user]').forEach((btn) => {
          if (btn.disabled) return;
          const isSel = btn.dataset.sfPickUser === sendSelectedUserId;
          btn.classList.toggle('is-selected', isSel);
          const tag = btn.querySelector('.pp-tag-selected, .sf-pick-hint');
          if (tag) {
            tag.className = isSel ? 'pp-tag-selected' : 'sf-pick-hint';
            tag.textContent = tr(isSel ? '✓ 已选' : '选择');
          }
        });
        const submitBtn = document.getElementById('sfSubmitBtn') as HTMLButtonElement | null;
        if (submitBtn) {
          const cfg = getCachedRuntimeConfig();
          const sendLimit = inboxData?.quota.sendLimit ?? cfg.social.dailySendLimit;
          const sentToday = inboxData?.quota.sentToday ?? 0;
          const remaining = Math.max(0, sendLimit - sentToday);
          submitBtn.disabled = !sendSelectedUserId || remaining === 0 || sendBusy;
          const span = submitBtn.querySelector('span');
          const pickedName = pickUser.dataset.sfUserName ?? '';
          if (span) span.textContent = pickedName ? tr(`送给 ${pickedName}`) : tr('请选择好友');
        }
        const statusEl = document.getElementById('sfStatusMsg');
        if (statusEl) {
          statusEl.hidden = true;
          statusEl.textContent = '';
        }
        return;
      }

      if (target.closest('[data-sf-submit]')) {
        if (sendBusy || !sendCardKey || !sendSelectedUserId) return;
        sendBusy = true;
        sendStatus = '正在同步存档并发送赠礼…';
        sendStatusErr = false;
        renderSendCardModal();

        if (getSyncState().pendingChanges || !getSyncState().lastSyncedAt) {
          await pushCloudStateNow();
        }
        const person = loadCollectedPerson(sendCardKey);
        const res = await sendCardGift({
          recipientId: sendSelectedUserId,
          cardKey: sendCardKey,
          cardWish: save.cardWishes[sendCardKey] ?? 0,
          cardName: nameOf(person, save.nameOverrides),
          cardTier: person.tier,
          cardScore: person.score,
          message: sendMsg.trim(),
        });
        sendBusy = false;
        if (res.ok) {
          sfx('giftArrive');
          if (inboxData) inboxData.quota = res.quota;
          sendSelectedUserId = null;
          sendMsg = '';
          sendStatus = tr(`已成功送出「${res.gift.cardName}」给 ${res.gift.recipientDisplayName} ✓`);
          sendStatusErr = false;
          void refreshInboxState({ silent: true });
        } else {
          sfx('softDeny');
          sendStatus = tr(res.error);
          sendStatusErr = true;
        }
        renderSendCardModal();
      }
    }
  });

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let sfComposing = false;

  const runFriendSearch = async () => {
    const seq = ++sendSearchSeq;
    sendPlayersLoading = true;
    sendSearchError = '';
    const listEl = document.getElementById('sfPlayerList');
    if (listEl) {
      listEl.innerHTML = renderSendPlayerListInner();
      if (getLang() !== 'zh') trNode(listEl);
    }
    const res = await searchPlayers(sendSearch, 24);
    if (seq !== sendSearchSeq) return;
    sendPlayersLoading = false;
    sendPlayers = res.players;
    sendSearchError = res.error ?? '';
    if (getDialog().open && document.querySelector('[data-send-friend-modal]')) {
      const targetList = document.getElementById('sfPlayerList');
      if (targetList) {
        targetList.innerHTML = renderSendPlayerListInner();
        if (getLang() !== 'zh') trNode(targetList);
      }
    }
  };

  dialogBody.addEventListener('compositionstart', (event) => {
    if ((event.target as HTMLElement)?.id === 'sfPlayerSearch') sfComposing = true;
  });
  dialogBody.addEventListener('compositionend', (event) => {
    if ((event.target as HTMLElement)?.id === 'sfPlayerSearch') {
      sfComposing = false;
      sendSearch = (event.target as HTMLInputElement).value;
      if (searchTimer) clearTimeout(searchTimer);
      void runFriendSearch();
    }
  });

  dialogBody.addEventListener('input', (event) => {
    const target = event.target as HTMLElement;
    if (target.id === 'sfPlayerSearch') {
      if (sfComposing) return;
      sendSearch = (target as HTMLInputElement).value;
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => void runFriendSearch(), 220);
    } else if (target.id === 'sfGiftMsg') {
      sendMsg = (target as HTMLInputElement).value;
    }
  });
}
