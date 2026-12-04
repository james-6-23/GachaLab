import {themes, themeOf} from '@/core/exhibitions';
import type { Person } from '@/types/game';
import { getLang, tr } from '@/core/i18n';
import { formatLuckBp } from '@/core/leaderboardMetrics';
import { calendar, loadPerson, nameOf, safe, validKey } from '@/core/person';
import { renderPixelAvatarSvg } from '@/core/pixelAvatar';
import { number } from '@/core/rng';
import { isGifted, isNamesakeCard, loadCollectedPerson, save } from '@/core/store';
import { RARITIES } from '@/data/abilities';
import { applyWish } from '@/data/wishes';
import { getAuthState } from '@/cloud/client';
import { getCachedRuntimeConfig } from '@/cloud/runtimeConfig';
import {
  fetchGiftInbox,
  fetchPlayerArchive,
  sendCardGift,
  type GiftQuota,
  type PublicPlayerArchive,
} from '@/cloud/socialApi';
import { getSyncState, pushCloudStateNow } from '@/cloud/sync';
import { sfx } from '@/render/audio';
import { icon } from '@/render/icons';
import { portrait } from '@/render/pixelPortrait';
import { app, byId } from '@/ui/appContext';
import { renderPerson } from '@/ui/cardView';
import { getDialog, openDialog } from '@/ui/dialog';
import { trNode } from '@/ui/i18nDom';

type ProfileTab = 'gallery' | 'overview' | 'binder' | 'gift';

const BINDER_PAGE_SIZE = 12;
const QUICK_MESSAGES = [
  '跨越千年的赠礼，请收下！',
  '帮你补全一块文明拼图 ✦',
  '这份欧气分你一半！',
  '历史上难得一遇的灵魂，送给你',
];

interface ProfileCardEntry {
  key: string;
  person: Person;
  displayName: string;
  isFavorite: boolean;
  iOwn: boolean;
}

interface GiftCandidate {
  key: string;
  person: Person;
  displayName: string;
  recipientOwns: boolean;
}

let currentTargetId: string | null = null;
let currentArchive: PublicPlayerArchive | null = null;
let currentTab: ProfileTab = 'overview';
let loadSeq = 0;

// Other player's binder filter state
let binderCardsCache: ProfileCardEntry[] = [];
let binderTier: number | null = null;
let binderFamousOnly = false;
let binderMissingOnly = false;
let binderSearch = '';
let binderPage = 0;

// Gift picker state
let giftTier: number | null = null;
let giftSearch = '';
let selectedGiftKey: string | null = null;
let giftMessage = '';
let myQuota: GiftQuota | null = null;
let giftSending = false;
let giftStatusMsg = '';
let giftStatusError = false;

function formatJoinDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString();
}

function hydrateOtherPerson(
  key: string,
  collection: NonNullable<PublicPlayerArchive['collection']>,
): Person {
  const base = loadPerson(key);
  const wishId = collection.cardWishes[key];
  return wishId ? applyWish(base, wishId) : base;
}

function rebuildOtherBinderCache(): void {
  binderCardsCache = [];
  if (!currentArchive?.collection) return;
  const col = currentArchive.collection;
  const favSet = new Set(col.favorites);
  const myKeys = new Set(save.keys);

  const list: ProfileCardEntry[] = [];
  for (const key of col.keys) {
    if (!validKey(key)) continue;
    try {
      const person = hydrateOtherPerson(key, col);
      const displayName = nameOf(person, col.nameOverrides);
      list.push({
        key,
        person,
        displayName,
        isFavorite: favSet.has(key),
        iOwn: myKeys.has(key),
      });
    } catch {}
  }
  list.sort((a, b) => b.person.tier - a.person.tier || b.person.score - a.person.score);
  binderCardsCache = list;
}

function buildMyGiftCandidates(): GiftCandidate[] {
  const recKeys = new Set(currentArchive?.collection?.keys ?? []);
  const out: GiftCandidate[] = [];
  for (const key of save.keys) {
    if (!validKey(key)) continue;
    if (isGifted(key) || isNamesakeCard(key)) continue;
    try {
      const person = loadCollectedPerson(key);
      out.push({
        key,
        person,
        displayName: nameOf(person, save.nameOverrides),
        recipientOwns: recKeys.has(key),
      });
    } catch {}
  }
  // Prioritize cards the recipient does NOT own, then by rarity & score
  out.sort((a, b) => {
    if (a.recipientOwns !== b.recipientOwns) return a.recipientOwns ? 1 : -1;
    return b.person.tier - a.person.tier || b.person.score - a.person.score;
  });
  return out;
}

function renderLeftColumn(archive: PublicPlayerArchive, isSelf: boolean): string {
  const { profile, stats } = archive;
  const cfg = getCachedRuntimeConfig();
  const canGift = !isSelf && Boolean(getAuthState().user) && cfg.features.social && profile.acceptGifts;
  const joinStr = formatJoinDate(profile.createdAt);

  return `<aside class="pp-col pp-col--left">
    <div class="pp-card-hero">
      <div class="pp-identity">
        <div class="px-avatar-frame px-avatar-frame--lg">${renderPixelAvatarSvg(profile.avatarCardKey, profile.username, { alt: profile.displayName })}</div>
        <div class="pp-identity-copy">
          <strong class="pp-name">${safe(profile.displayName)}${isSelf ? '<i class="lb-me-tag">我</i>' : ''}</strong>
          <small class="pp-handle">@${safe(profile.username)}</small>
          ${joinStr ? `<span class="pp-joined">加入于 ${safe(joinStr)}</span>` : ''}
        </div>
      </div>

      ${profile.bio ? `<p class="pp-bio">${safe(profile.bio)}</p>` : `<p class="pp-bio is-empty">这位史官很低调，还没有写个性签名。</p>`}

      <div class="pp-luck-pill">
        <span>${safe(stats?.luckTitle ?? '初入史册')}</span>
        ${stats && stats.totalCards >= 20 ? `<b>SR+ ${formatLuckBp(stats.luckRateBp)}</b>` : ''}
      </div>

      <div class="ap-kpi-grid pp-kpi-grid">
        <div class="ap-kpi"><span>等级</span><b>Lv.${number(stats?.level ?? 1)}</b></div>
        <div class="ap-kpi"><span>已收录</span><b>${number(stats?.totalCards ?? 0)}</b></div>
        <div class="ap-kpi"><span>历史名人</span><b>${number(stats?.historicalUnique ?? 0)}</b></div>
        <div class="ap-kpi"><span>综合分</span><b>${number(stats?.compositeScore ?? 0)}</b></div>
        <div class="ap-kpi"><span>点亮大区</span><b>${number(stats?.litRegions ?? 0)}/10</b></div>
        <div class="ap-kpi"><span>覆盖国家</span><b>${number(stats?.nationsCount ?? 0)}</b></div>
      </div>

      <div class="pp-left-actions">
        ${
          isSelf
            ? `<button type="button" class="cloud-btn cloud-btn--primary pp-cta-btn" data-pp-open-account>管理我的云端账号</button>`
            : canGift
              ? `<button type="button" class="cloud-submit-btn pp-cta-btn${currentTab === 'gift' ? ' is-active' : ''}" data-pp-tab="gift">
                  ${icon('gift')}<span>${currentTab === 'gift' ? '正在挑选赠卡…' : '赠送图鉴给 Ta'}</span>
                </button>`
              : `<button type="button" class="cloud-btn pp-cta-btn" disabled>${icon('lock')}<span>${profile.acceptGifts ? '登录后可赠送图鉴' : '对方已关闭接收赠卡'}</span></button>`
        }
      </div>
    </div>
  </aside>`;
}

function renderOverviewTab(archive: PublicPlayerArchive): string {
  const { stats, profile } = archive;
  const topSix = binderCardsCache.slice(0, 6);
  const topCardGrade = stats ? RARITIES[Math.max(0, Math.min(4, stats.topCardTier))]?.key ?? 'N' : 'N';

  return `<div class="pp-overview">
    <section class="ap-section ap-section--card">
      <h4>馆藏稀有度概览</h4>
      <div class="pp-rarity-strip">
        <div class="pp-r-chip UR"><span class="rarity UR">UR</span><b>${number(stats?.urCount ?? 0)}</b></div>
        <div class="pp-r-chip SSR"><span class="rarity SSR">SSR</span><b>${number(stats?.ssrCount ?? 0)}</b></div>
        <div class="pp-r-chip SR"><span class="rarity SR">SR</span><b>${number(stats?.srCount ?? 0)}</b></div>
        <div class="pp-r-chip N"><span>总开包</span><b>${number(stats?.draws ?? 0)}</b></div>
      </div>
      ${
        stats && stats.timeSpanYears > 0
          ? `<div class="ap-span-banner">Ta 的藏品横跨人类历史 <strong>${number(stats.timeSpanYears)}</strong> 年 · 覆盖 <strong>${number(stats.nationsCount)}</strong> 个国家与地区</div>`
          : ''
      }
    </section>

    ${
      stats?.topCardName
        ? `<section class="ap-section ap-section--card">
            <h4>镇馆代表卡</h4>
            <button type="button" class="pp-showcase-card rarity-frame ${topCardGrade}" ${stats.topCardKey && validKey(stats.topCardKey) ? `data-pp-preview-card="${safe(stats.topCardKey)}"` : 'disabled'}>
              <span class="rarity ${topCardGrade}">${topCardGrade}</span>
              <div class="pp-showcase-copy">
                <strong>${safe(stats.topCardName)}</strong>
                <small>单卡综合评分 ${number(stats.topCardScore)} 分 · 点击瞻仰完整档案</small>
              </div>
              <span class="pp-showcase-arrow">›</span>
            </button>
          </section>`
        : ''
    }

    <section class="ap-section ap-section--card">
      <div class="pp-sec-head">
        <h4>精选藏品${archive.collection ? ` (${number(binderCardsCache.length)})` : ''}</h4>
        ${
          archive.collection && binderCardsCache.length > 0
            ? `<button type="button" class="ap-mini-btn" data-pp-tab="binder">查看全部图鉴 ›</button>`
            : ''
        }
      </div>
      ${
        !archive.collection
          ? `<div class="pp-private-box">${icon('lock')}<div><strong>图鉴未公开</strong><small>${safe(profile.displayName)} 已开启私密图鉴保护</small></div></div>`
          : topSix.length === 0
            ? `<p class="pp-empty-note">对方还没有收录卡片，欢迎送出第一份赠礼！</p>`
            : `<div class="pp-mini-grid">
                ${topSix
                  .map((entry) => {
                    const grade = RARITIES[entry.person.tier]?.key ?? 'N';
                    return `<button type="button" class="pp-mini-card rarity-frame ${grade}" data-pp-preview-card="${safe(entry.key)}">
                      <span class="pp-mini-thumb"><canvas width="112" height="64" data-pp-canvas="${safe(entry.key)}" aria-hidden="true"></canvas></span>
                      <span class="pp-mini-body">
                        <span class="pp-mini-top"><span class="rarity ${grade}">${grade}</span>${entry.iOwn ? '<i class="pp-own-dot">已有</i>' : '<i class="pp-miss-dot">我缺</i>'}</span>
                        <strong>${safe(entry.displayName)}</strong>
                        <small>${safe(entry.person.nation || entry.person.place)} · ${entry.person.score}分</small>
                      </span>
                    </button>`;
                  })
                  .join('')}
              </div>`
      }
    </section>
  </div>`;
}

function renderBinderResultsInner(): string {
  const q = binderSearch.trim().toLowerCase();
  const filtered = binderCardsCache.filter((entry) => {
    if (binderTier !== null && entry.person.tier !== binderTier) return false;
    if (binderFamousOnly && !entry.person.historical) return false;
    if (binderMissingOnly && entry.iOwn) return false;
    if (q) {
      const hay = `${entry.displayName} ${entry.person.nation} ${entry.person.place} ${entry.person.role} ${entry.person.era}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / BINDER_PAGE_SIZE));
  binderPage = Math.max(0, Math.min(binderPage, totalPages - 1));
  const slice = filtered.slice(binderPage * BINDER_PAGE_SIZE, (binderPage + 1) * BINDER_PAGE_SIZE);

  return `<div class="pp-binder-count">匹配 <b>${number(filtered.length)}</b> / ${number(binderCardsCache.length)} 张卡片（点击卡片可只读预览详情）</div>
    ${
      slice.length === 0
        ? `<div class="pp-empty-box">没有符合条件的卡片</div>`
        : `<div class="pp-binder-grid">
            ${slice
              .map((entry) => {
                const grade = RARITIES[entry.person.tier]?.key ?? 'N';
                return `<button type="button" class="pp-card-tile rarity-frame ${grade}" data-pp-preview-card="${safe(entry.key)}">
                  <span class="pp-tile-thumb"><canvas width="144" height="82" data-pp-canvas="${safe(entry.key)}" aria-hidden="true"></canvas></span>
                  <span class="pp-tile-meta">
                    <span class="pp-tile-row">
                      <span class="rarity ${grade}">${grade}</span>
                      ${entry.isFavorite ? '<span class="pp-fav-heart" aria-label="对方已收藏">♥</span>' : ''}
                      ${entry.iOwn ? '<i class="pp-own-dot">已有</i>' : '<i class="pp-miss-dot">我缺</i>'}
                    </span>
                    <strong>${safe(entry.displayName)}</strong>
                    <small>${safe(calendar(entry.person.year))} · ${safe(entry.person.nation || entry.person.place)}</small>
                  </span>
                </button>`;
              })
              .join('')}
          </div>`
    }
    ${
      totalPages > 1
        ? `<div class="pp-pager">
            <button type="button" class="cloud-btn" data-pp-page="${binderPage - 1}" ${binderPage === 0 ? 'disabled' : ''}>上一页</button>
            <span>第 ${binderPage + 1} / ${totalPages} 页</span>
            <button type="button" class="cloud-btn" data-pp-page="${binderPage + 1}" ${binderPage >= totalPages - 1 ? 'disabled' : ''}>下一页</button>
          </div>`
        : ''
    }`;
}

function renderBinderTab(archive: PublicPlayerArchive): string {
  if (!archive.collection) {
    return `<div class="pp-private-full">
      <div class="pp-private-ico">${icon('lock')}</div>
      <h4>该玩家的图鉴已设为私密</h4>
      <p>${safe(archive.profile.displayName)} 在隐私设置中关闭了公开图鉴，但你仍可在档案概览查看其榜单成就${archive.profile.acceptGifts ? '或赠送图鉴给 Ta' : ''}。</p>
    </div>`;
  }

  return `<div class="pp-binder-wrap">
    <div class="pp-filter-bar">
      <div class="pp-search-box">
        ${icon('search')}
        <input type="search" id="ppBinderSearch" value="${safe(binderSearch)}" aria-label="搜索对方图鉴卡片" placeholder="搜姓名、国家、职业、时代…" autocomplete="off">
      </div>
      <div class="pp-filter-chips">
        <button type="button" class="pp-chip${binderTier === null ? ' is-on' : ''}" data-pp-tier="all">全部</button>
        ${[4, 3, 2, 1, 0]
          .map((t) => {
            const k = RARITIES[t].key;
            return `<button type="button" class="pp-chip${binderTier === t ? ' is-on' : ''}" data-pp-tier="${t}">${k}</button>`;
          })
          .join('')}
        <button type="button" class="pp-chip${binderFamousOnly ? ' is-on' : ''}" data-pp-famous>名人</button>
        <button type="button" class="pp-chip pp-chip--accent${binderMissingOnly ? ' is-on' : ''}" data-pp-missing>我未收录</button>
      </div>
    </div>
    <div id="ppBinderResults">${renderBinderResultsInner()}</div>
  </div>`;
}

let giftShowAll = false;
const sentCardKeysForTarget = new Set<string>();

function renderGiftListInner(): { html: string; selectedName: string | null } {
  const candidates = buildMyGiftCandidates();
  const q = giftSearch.trim().toLowerCase();
  const filtered = candidates.filter((c) => {
    if (giftTier !== null && c.person.tier !== giftTier) return false;
    if (q) {
      const hay = `${c.displayName} ${c.person.nation} ${c.person.place} ${c.person.role}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (
    selectedGiftKey &&
    !candidates.some((c) => c.key === selectedGiftKey && !c.recipientOwns && !sentCardKeysForTarget.has(c.key))
  ) {
    selectedGiftKey = null;
  }
  const selected = candidates.find((c) => c.key === selectedGiftKey) ?? null;

  const limit = giftShowAll ? filtered.length : 60;
  const visible = filtered.slice(0, limit);
  const moreCount = filtered.length - visible.length;

  const html =
    filtered.length === 0
      ? `<div class="pp-empty-box">你当前没有符合条件的可赠送卡片（获赠卡与同名卡不可转赠）</div>`
      : `<div class="pp-gift-list" id="ppGiftList">
          ${visible
            .map((c) => {
              const grade = RARITIES[c.person.tier]?.key ?? 'N';
              const isSel = c.key === selectedGiftKey;
              const isJustSent = sentCardKeysForTarget.has(c.key);
              const disabled = c.recipientOwns || isJustSent;
              return `<button type="button" class="pp-gift-row rarity-frame ${grade}${isSel ? ' is-selected' : ''}${disabled ? ' is-owned' : ''}" data-pp-pick-card="${safe(c.key)}" data-pp-card-name="${safe(c.displayName)}" ${disabled ? 'disabled' : ''}>
                <span class="rarity ${grade}">${grade}</span>
                <span class="pp-gift-row-info">
                  <strong>${safe(c.displayName)}</strong>
                  <small>${safe(c.person.nation || c.person.place)} · 评分 ${c.person.score}</small>
                </span>
                ${
                  isJustSent
                    ? '<span class="pp-tag-owned">已送出 ✓</span>'
                    : c.recipientOwns
                      ? '<span class="pp-tag-owned">对方已有</span>'
                      : isSel
                        ? '<span class="pp-tag-selected">✓ 已选中</span>'
                        : '<span class="pp-tag-need">对方缺卡</span>'
                }
              </button>`;
            })
            .join('')}
          ${
            moreCount > 0
              ? `<button type="button" class="cloud-btn pp-gift-more-btn" data-pp-gift-more>显示其余 ${number(moreCount)} 张（当前前 ${visible.length} / ${number(filtered.length)} 张）</button>`
              : ''
          }
        </div>`;

  return { html, selectedName: selected?.displayName ?? null };
}

function renderGiftPickerTab(archive: PublicPlayerArchive): string {
  const cfg = getCachedRuntimeConfig();
  const sendLimit = myQuota?.sendLimit ?? cfg.social.dailySendLimit;
  const sentToday = myQuota?.sentToday ?? 0;
  const remaining = Math.max(0, sendLimit - sentToday);
  const { html: listHtml, selectedName } = renderGiftListInner();

  return `<div class="pp-gift-picker">
    <div class="pp-gift-head">
      <div>
        <h4>挑选一张卡片赠予 ${safe(archive.profile.displayName)}</h4>
        <small>拓片分享模式：送出后你仍保留原卡，获赠卡不可二次转赠</small>
      </div>
      <span class="pp-quota-pill${remaining === 0 ? ' is-full' : ''}">今日剩余赠送 <b>${remaining}/${sendLimit}</b></span>
    </div>

    <div class="pp-filter-bar">
      <div class="pp-search-box">
        ${icon('search')}
        <input type="search" id="ppGiftSearch" value="${safe(giftSearch)}" aria-label="搜索我可赠送的卡片" placeholder="搜索我可赠送的卡片…" autocomplete="off">
      </div>
      <div class="pp-filter-chips">
        <button type="button" class="pp-chip${giftTier === null ? ' is-on' : ''}" data-pp-gtier="all">全部</button>
        ${[4, 3, 2, 1, 0]
          .map((t) => `<button type="button" class="pp-chip${giftTier === t ? ' is-on' : ''}" data-pp-gtier="${t}">${RARITIES[t].key}</button>`)
          .join('')}
      </div>
    </div>

    <div id="ppGiftResults">${listHtml}</div>

    <div class="pp-gift-compose">
      <div class="pp-quick-msgs">
        ${QUICK_MESSAGES.map((m) => `<button type="button" class="pp-msg-chip" data-pp-quick-msg="${safe(m)}">${safe(m)}</button>`).join('')}
      </div>
      <div class="pp-compose-row">
        <input type="text" id="ppGiftMessage" maxlength="80" value="${safe(giftMessage)}" aria-label="给对方的寄语" placeholder="可选：附上一句给对方的寄语（最多 80 字）">
        <button type="button" class="cloud-submit-btn pp-send-btn" id="ppConfirmSendBtn" data-pp-confirm-send ${!selectedName || remaining === 0 || giftSending ? 'disabled' : ''}>
          ${icon('send')}<span>${giftSending ? '发送中…' : selectedName ? `送出 ${safe(selectedName)}` : '请先选择卡片'}</span>
        </button>
      </div>
      ${giftStatusMsg ? `<p class="cloud-msg${giftStatusError ? ' is-error' : ' is-ok'}" id="ppGiftStatusMsg" role="status">${safe(giftStatusMsg)}</p>` : '<p class="cloud-msg" id="ppGiftStatusMsg" role="status" hidden></p>'}
    </div>
  </div>`;
}

function paintVisibleProfileCanvases(): void {
  if (!currentArchive?.collection) return;
  const col = currentArchive.collection;
  const body = byId('dialogBody');
  body.querySelectorAll<HTMLCanvasElement>('canvas[data-pp-canvas]').forEach((canvas) => {
    const key = canvas.dataset.ppCanvas;
    if (!key || !validKey(key)) return;
    try {
      portrait(canvas, hydrateOtherPerson(key, col));
    } catch {}
  });
}

function renderPlayerProfileBody(): void {
  if (!currentArchive) return;
  const auth = getAuthState();
  const isSelf = Boolean(auth.user && auth.user.id === currentArchive.profile.id);

  const rightContent =
    currentTab === 'gallery' ? (currentArchive.exhibitions ?? []).map(show=>`<article><strong>${safe(show.week)} · ${safe(themes[themeOf(show.week)])}</strong><p>${show.cards.filter(validKey).map(k=>safe(nameOf(loadPerson(k)))).join(' ／ ')}</p></article>`).join('') || '暂无公开展览' :
    currentTab === 'binder'
      ? renderBinderTab(currentArchive)
      : currentTab === 'gift' && !isSelf
        ? renderGiftPickerTab(currentArchive)
        : renderOverviewTab(currentArchive);

  const html = `<div class="player-profile-modal" data-player-profile="${safe(currentArchive.profile.id)}">
    ${renderLeftColumn(currentArchive, isSelf)}
    <section class="pp-col pp-col--right">
      <div class="pp-tabs" role="tablist" aria-label="玩家档案栏目">
        ${currentArchive.collection ? '<button type="button" role="tab" class="pp-tab" data-pp-tab="gallery">展览</button>' : ''}
        <button type="button" role="tab" class="pp-tab" data-pp-tab="overview" aria-selected="${currentTab === 'overview'}">档案概览</button>
        <button type="button" role="tab" class="pp-tab" data-pp-tab="binder" aria-selected="${currentTab === 'binder'}">Ta 的图鉴${currentArchive.collection ? ` (${number(binderCardsCache.length)})` : ''}</button>
        ${
          !isSelf && currentArchive.profile.acceptGifts && auth.user
            ? `<button type="button" role="tab" class="pp-tab pp-tab--gift" data-pp-tab="gift" aria-selected="${currentTab === 'gift'}">🎁 赠送图鉴</button>`
            : ''
        }
      </div>
      <div class="pp-right-stage">${rightContent}</div>
    </section>
  </div>`;

  openDialog(`${currentArchive.profile.displayName} 的史官档案`, html, null, {
    size: 'wide',
    kind: 'player-profile',
    headerExtra: `<span class="dialog-head-pill">@${safe(currentArchive.profile.username)}</span>`,
  });
  if (getLang() !== 'zh') trNode(byId('dialogBody'));
  requestAnimationFrame(paintVisibleProfileCanvases);
}

export async function openPlayerProfile(
  targetUserId: string,
  initialTab: ProfileTab = 'overview',
): Promise<void> {
  const cfg = getCachedRuntimeConfig();
  if (!cfg.features.social) return;

  const seq = ++loadSeq;
  currentTargetId = targetUserId;
  currentTab = initialTab;
  binderTier = null;
  binderFamousOnly = false;
  binderMissingOnly = false;
  binderSearch = '';
  binderPage = 0;
  giftTier = null;
  giftSearch = '';
  giftShowAll = false;
  sentCardKeysForTarget.clear();
  selectedGiftKey = null;
  giftMessage = '';
  giftStatusMsg = '';
  giftStatusError = false;

  sfx('nav');
  openDialog(
    '玩家档案',
    `<div class="pp-loading"><div class="lb-skel-card"></div><div class="lb-skel-card"></div><p>正在读取史官档案与图鉴…</p></div>`,
    null,
    { size: 'wide', kind: 'player-profile' },
  );
  if (getLang() !== 'zh') trNode(byId('dialogBody'));

  const [archiveRes, inboxRes] = await Promise.all([
    fetchPlayerArchive(targetUserId),
    getAuthState().user ? fetchGiftInbox() : Promise.resolve({ data: null }),
  ]);

  if (seq !== loadSeq || !getDialog().open || getDialog().dataset.kind !== 'player-profile') return;

  if (!archiveRes.archive) {
    openDialog(
      '无法查看档案',
      `<div class="pp-private-full" data-player-profile-error="${safe(targetUserId)}">
        <p>${safe(archiveRes.error || '未找到该玩家档案')}</p>
        <button type="button" class="cloud-btn cloud-btn--primary" data-pp-retry="${safe(targetUserId)}">重新加载</button>
      </div>`,
      null,
      { size: 'wide', kind: 'player-profile' },
    );
    if (getLang() !== 'zh') trNode(byId('dialogBody'));
    return;
  }

  currentArchive = archiveRes.archive;
  myQuota = inboxRes.data?.quota ?? myQuota;
  rebuildOtherBinderCache();
  renderPlayerProfileBody();
}

export function bindPlayerProfileEvents(): void {
  app.hooks.openPlayerProfile = (uid, tab = 'overview') => {
    void openPlayerProfile(uid, tab);
  };

  const dialogBody = byId('dialogBody');

  const patchBinderResultsOnly = () => {
    const el = document.getElementById('ppBinderResults');
    if (!el || !currentArchive) return;
    el.innerHTML = renderBinderResultsInner();
    if (getLang() !== 'zh') trNode(el);
    requestAnimationFrame(paintVisibleProfileCanvases);
  };

  const patchGiftResultsOnly = () => {
    const el = document.getElementById('ppGiftResults');
    if (!el || !currentArchive) return;
    const { html, selectedName } = renderGiftListInner();
    el.innerHTML = html;
    if (getLang() !== 'zh') trNode(el);
    updateSendButtonInPlace(selectedName);
  };

  const updateSendButtonInPlace = (selectedName: string | null) => {
    const btn = document.getElementById('ppConfirmSendBtn') as HTMLButtonElement | null;
    if (!btn) return;
    const cfg = getCachedRuntimeConfig();
    const sendLimit = myQuota?.sendLimit ?? cfg.social.dailySendLimit;
    const sentToday = myQuota?.sentToday ?? 0;
    const remaining = Math.max(0, sendLimit - sentToday);
    btn.disabled = !selectedName || remaining === 0 || giftSending;
    const span = btn.querySelector('span');
    if (span) {
      span.textContent = giftSending
        ? tr('发送中…')
        : selectedName
          ? tr(`送出 ${selectedName}`)
          : tr('请先选择卡片');
    }
  };

  dialogBody.addEventListener('click', async (event) => {
    const target = event.target as Element;

    const retryBtn = target.closest<HTMLButtonElement>('[data-pp-retry]');
    if (retryBtn?.dataset.ppRetry) {
      void openPlayerProfile(retryBtn.dataset.ppRetry, currentTab);
      return;
    }

    const host = target.closest('[data-player-profile]');
    if (!host || !currentArchive) return;

    if (target.closest('[data-pp-open-account]')) {
      app.hooks.openAccountDialog();
      return;
    }

    const tabBtn = target.closest<HTMLElement>('[data-pp-tab]');
    if (tabBtn) {
      const next = tabBtn.dataset.ppTab as ProfileTab;
      if (next && next !== currentTab) {
        sfx('tick');
        currentTab = next;
        giftStatusMsg = '';
        renderPlayerProfileBody();
      }
      return;
    }

    const tierBtn = target.closest<HTMLElement>('[data-pp-tier]');
    if (tierBtn) {
      sfx('tick');
      binderTier = tierBtn.dataset.ppTier === 'all' ? null : Number(tierBtn.dataset.ppTier);
      binderPage = 0;
      host.querySelectorAll<HTMLElement>('[data-pp-tier]').forEach((b) => {
        b.classList.toggle('is-on', b === tierBtn);
      });
      patchBinderResultsOnly();
      return;
    }

    if (target.closest('[data-pp-famous]')) {
      sfx('tick');
      binderFamousOnly = !binderFamousOnly;
      binderPage = 0;
      host.querySelector('[data-pp-famous]')?.classList.toggle('is-on', binderFamousOnly);
      patchBinderResultsOnly();
      return;
    }

    if (target.closest('[data-pp-missing]')) {
      sfx('tick');
      binderMissingOnly = !binderMissingOnly;
      binderPage = 0;
      host.querySelector('[data-pp-missing]')?.classList.toggle('is-on', binderMissingOnly);
      patchBinderResultsOnly();
      return;
    }

    const pageBtn = target.closest<HTMLButtonElement>('[data-pp-page]');
    if (pageBtn && !pageBtn.disabled) {
      sfx('tick');
      binderPage = Number(pageBtn.dataset.ppPage) || 0;
      patchBinderResultsOnly();
      return;
    }

    const gTierBtn = target.closest<HTMLElement>('[data-pp-gtier]');
    if (gTierBtn) {
      sfx('tick');
      giftTier = gTierBtn.dataset.ppGtier === 'all' ? null : Number(gTierBtn.dataset.ppGtier);
      giftShowAll = false;
      host.querySelectorAll<HTMLElement>('[data-pp-gtier]').forEach((b) => {
        b.classList.toggle('is-on', b === gTierBtn);
      });
      patchGiftResultsOnly();
      return;
    }

    if (target.closest('[data-pp-gift-more]')) {
      sfx('tick');
      giftShowAll = true;
      patchGiftResultsOnly();
      return;
    }

    const pickBtn = target.closest<HTMLButtonElement>('[data-pp-pick-card]');
    if (pickBtn && !pickBtn.disabled) {
      sfx('tick');
      selectedGiftKey = pickBtn.dataset.ppPickCard ?? null;
      giftStatusMsg = '';
      // Update selection in place so the gift list scroll position never jumps to top
      const list = document.getElementById('ppGiftList');
      list?.querySelectorAll<HTMLButtonElement>('[data-pp-pick-card]').forEach((btn) => {
        if (btn.disabled) return;
        const isSel = btn.dataset.ppPickCard === selectedGiftKey;
        btn.classList.toggle('is-selected', isSel);
        const tag = btn.querySelector('.pp-tag-selected, .pp-tag-need');
        if (tag) {
          tag.className = isSel ? 'pp-tag-selected' : 'pp-tag-need';
          tag.textContent = tr(isSel ? '✓ 已选中' : '对方缺卡');
        }
      });
      updateSendButtonInPlace(pickBtn.dataset.ppCardName ?? null);
      const statusEl = document.getElementById('ppGiftStatusMsg');
      if (statusEl) {
        statusEl.hidden = true;
        statusEl.textContent = '';
      }
      return;
    }

    const quickMsgBtn = target.closest<HTMLElement>('[data-pp-quick-msg]');
    if (quickMsgBtn) {
      sfx('tick');
      giftMessage = quickMsgBtn.dataset.ppQuickMsg ?? '';
      const input = document.getElementById('ppGiftMessage') as HTMLInputElement | null;
      if (input) input.value = giftMessage;
      return;
    }

    const previewBtn = target.closest<HTMLButtonElement>('[data-pp-preview-card]');
    if (previewBtn && !previewBtn.disabled) {
      const key = previewBtn.dataset.ppPreviewCard;
      if (key && validKey(key)) {
        sfx('flip');
        const col = currentArchive.collection;
        const person = col ? hydrateOtherPerson(key, col) : loadPerson(key);
        const returnUid = currentArchive.profile.id;
        const returnTab = currentTab;
        app.socialPreviewReturn = () => {
          void openPlayerProfile(returnUid, returnTab);
        };
        getDialog().close();
        renderPerson(person, 'social', false);
      }
      return;
    }

    if (target.closest('[data-pp-confirm-send]')) {
      if (giftSending || !selectedGiftKey || !currentTargetId) return;
      giftSending = true;
      giftStatusMsg = '正在同步存档并发送赠礼…';
      giftStatusError = false;
      renderPlayerProfileBody();

      // Ensure sender's newly drawn card is persisted in cloud save before server ownership check
      if (getSyncState().pendingChanges || !getSyncState().lastSyncedAt) {
        const synced = await pushCloudStateNow();
        if (!synced && getSyncState().error) {
          giftSending = false;
          sfx('softDeny');
          giftStatusMsg = tr(getSyncState().error || '云端同步失败，请稍后重试');
          giftStatusError = true;
          renderPlayerProfileBody();
          return;
        }
      }

      const sendingKey = selectedGiftKey;
      const person = loadCollectedPerson(sendingKey);
      const res = await sendCardGift({
        recipientId: currentTargetId,
        cardKey: sendingKey,
        cardWish: save.cardWishes[sendingKey] ?? 0,
        cardName: nameOf(person, save.nameOverrides),
        cardTier: person.tier,
        cardScore: person.score,
        message: giftMessage.trim(),
      });

      giftSending = false;
      if (res.ok) {
        sfx('giftArrive');
        myQuota = res.quota;
        sentCardKeysForTarget.add(sendingKey);
        selectedGiftKey = null;
        giftMessage = '';
        giftStatusMsg = tr(`已成功将「${res.gift.cardName}」送入对方收件箱 ✓`);
        giftStatusError = false;
        app.hooks.refreshInboxState();
      } else {
        sfx('softDeny');
        giftStatusMsg = tr(res.error);
        giftStatusError = true;
      }
      renderPlayerProfileBody();
    }
  });

  let ppComposing = false;
  let ppSearchTimer: ReturnType<typeof setTimeout> | null = null;

  dialogBody.addEventListener('compositionstart', (event) => {
    const id = (event.target as HTMLElement)?.id;
    if (id === 'ppBinderSearch' || id === 'ppGiftSearch') ppComposing = true;
  });

  dialogBody.addEventListener('compositionend', (event) => {
    const target = event.target as HTMLElement;
    if (target.id === 'ppBinderSearch') {
      ppComposing = false;
      binderSearch = (target as HTMLInputElement).value;
      binderPage = 0;
      patchBinderResultsOnly();
    } else if (target.id === 'ppGiftSearch') {
      ppComposing = false;
      giftSearch = (target as HTMLInputElement).value;
      giftShowAll = false;
      patchGiftResultsOnly();
    }
  });

  dialogBody.addEventListener('input', (event) => {
    const target = event.target as HTMLElement;
    if (target.id === 'ppBinderSearch') {
      if (ppComposing) return;
      binderSearch = (target as HTMLInputElement).value;
      binderPage = 0;
      if (ppSearchTimer) clearTimeout(ppSearchTimer);
      ppSearchTimer = setTimeout(patchBinderResultsOnly, 120);
    } else if (target.id === 'ppGiftSearch') {
      if (ppComposing) return;
      giftSearch = (target as HTMLInputElement).value;
      giftShowAll = false;
      if (ppSearchTimer) clearTimeout(ppSearchTimer);
      ppSearchTimer = setTimeout(patchGiftResultsOnly, 120);
    } else if (target.id === 'ppGiftMessage') {
      giftMessage = (target as HTMLInputElement).value;
    }
  });
}
