import { computePersonalArchiveStats } from '@/core/gameplay';
import { getLang } from '@/core/i18n';
import { calendar, nameOf, safe } from '@/core/person';
import { renderPixelAvatarSvg } from '@/core/pixelAvatar';
import { number } from '@/core/rng';
import { loadCollectedPerson, save } from '@/core/store';
import { getAuthState } from '@/cloud/client';
import { getCachedRuntimeConfig } from '@/cloud/runtimeConfig';
import { RARITIES } from '@/data/abilities';
import { sfx } from '@/render/audio';
import { app, byId } from '@/ui/appContext';
import { renderPerson } from '@/ui/cardView';
import { getDialog, openDialog } from '@/ui/dialog';
import { trNode } from '@/ui/i18nDom';

function fmtPct(v: number): string {
  if (v === 0) return '0%';
  if (v < 0.1) return `${v.toFixed(2)}%`;
  return `${v.toFixed(1)}%`;
}

function formatPlainAge(months: number): string {
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (y <= 0) return `${m}个月`;
  return m > 0 ? `${y}岁${m}个月` : `${y}岁`;
}

export function showArchiveProfile(): void {
  if (app.opening || app.batchOpening || app.chestBusy) return;
  const stats = computePersonalArchiveStats(save);
  const auth = getAuthState();
  const cfg = getCachedRuntimeConfig();
  const profile = auth.user && auth.profile ? auth.profile : null;
  sfx('nav');

  const cardBtn = (key: string, label: string, sub: string, tier: number) => {
    const grade = RARITIES[tier].key;
    return `<button type="button" class="ap-record-card rarity-frame ${grade}" data-archive-card="${key}">
      <span class="ap-rec-label">${safe(label)}</span>
      <strong class="ap-rec-name"><span class="rarity ${grade}">${grade}</span>${safe(nameOf(loadCollectedPerson(key), save.nameOverrides))}</strong>
      <small class="ap-rec-sub">${safe(sub)}</small>
    </button>`;
  };

  const recordsHtml: string[] = [];
  if (stats.earliest) {
    recordsHtml.push(cardBtn(stats.earliest.key, '最早出生', calendar(stats.earliest.birth), stats.earliest.tier));
  }
  if (stats.latest) {
    recordsHtml.push(cardBtn(stats.latest.key, '最晚出生', calendar(stats.latest.birth), stats.latest.tier));
  }
  if (stats.longestLife && stats.longestLife.life !== null) {
    recordsHtml.push(
      cardBtn(stats.longestLife.key, '最长寿记录', formatPlainAge(stats.longestLife.life), stats.longestLife.tier),
    );
  }

  const identityHtml = profile
    ? `<div class="ap-identity-bar">
        <div class="px-avatar-frame px-avatar-frame--md">${renderPixelAvatarSvg(profile.avatarCardKey, profile.username, { alt: profile.displayName })}</div>
        <div class="ap-identity-meta">
          <strong>${safe(profile.displayName)}</strong>
          <small>@${safe(profile.username)}</small>
          ${profile.bio ? `<p class="ap-identity-bio">${safe(profile.bio)}</p>` : ''}
        </div>
        ${
          cfg.features.auth
            ? `<button type="button" class="ap-mini-btn" data-archive-open-account>云端账号 ›</button>`
            : ''
        }
      </div>`
    : '';

  const maxPct = Math.max(10, ...stats.rarityRows.map((r) => Math.max(r.actualPct, r.expectedPct)));

  openDialog(
    '我的历史档案',
    `<div class="archive-profile archive-profile--wide">
      <div class="ap-col ap-col--left">
        <div class="ap-hero">
          ${identityHtml}
          <div class="ap-hero-top">
            <div class="ap-hero-badge">${safe(stats.luckTitle)}</div>
            <p class="ap-hero-sub">${safe(stats.luckSubtitle)}</p>
          </div>
          <div class="ap-kpi-grid">
            <div class="ap-kpi"><span>等级</span><b>${number(stats.level)} 级</b></div>
            <div class="ap-kpi"><span>已收录</span><b>${number(stats.totalCards)}</b></div>
            <div class="ap-kpi"><span>历史名人</span><b>${number(stats.historicalUnique)}</b></div>
            <div class="ap-kpi"><span>已开卡包</span><b>${number(stats.draws)}</b></div>
            <div class="ap-kpi"><span>点亮大区</span><b>${stats.litRegions}/${stats.totalRegions}</b></div>
            <div class="ap-kpi"><span>史料余额</span><b>${number(stats.chronicles)}</b></div>
          </div>
          ${
            stats.timeSpanYears > 0
              ? `<div class="ap-span-banner">藏品横跨人类历史 <strong>${number(stats.timeSpanYears)}</strong> 年 · 覆盖 <strong>${number(stats.nationsCount)}</strong> 个国家与地区</div>`
              : `<div class="ap-span-banner">开启更多卡包，解锁你的历史时间跨度与文明足迹</div>`
          }
        </div>

        ${
          stats.topRegions.length || stats.topRoles.length || stats.topWishTheme
            ? `<section class="ap-section ap-section--card">
                <h4>收藏画像</h4>
                <div class="ap-tags-wrap">
                  ${stats.topRegions.map((r) => `<span class="ap-tag">常遇地区：<b>${safe(r.name)}</b> (${r.count})</span>`).join('')}
                  ${stats.topRoles.map((r) => `<span class="ap-tag">常见身份：<b>${safe(r.name)}</b> (${r.count})</span>`).join('')}
                  ${stats.topWishTheme ? `<span class="ap-tag ap-tag--wish">最常听见的心愿：<b>${safe(stats.topWishTheme.name)}</b> (${stats.topWishTheme.count})</span>` : ''}
                </div>
              </section>`
            : ''
        }
      </div>

      <div class="ap-col ap-col--right">
        <section class="ap-section ap-section--card">
          <h4>欧气实测 vs 当前理论概率</h4>
          <div class="ap-luck-table">
            <div class="ap-luck-head"><span>稀有度</span><span>数量</span><span>实测占比</span><span>当前理论</span></div>
            ${stats.rarityRows
              .map((r) => {
                const up = r.actualCount > 0 && r.deltaPct > 0.25 && r.tier >= 2;
                const barW = Math.min(100, Math.round((r.actualPct / maxPct) * 100));
                return `<div class="ap-luck-row${up ? ' is-lucky' : ''}">
                  <span class="rarity ${r.key}">${r.key}</span>
                  <b>${number(r.actualCount)}</b>
                  <div class="ap-luck-bar-cell">
                    <strong class="ap-luck-actual">${fmtPct(r.actualPct)}</strong>
                    <span class="ap-luck-bar"><i style="width:${barW}%"></i></span>
                  </div>
                  <span class="ap-luck-exp">${fmtPct(r.expectedPct)}</span>
                </div>`;
              })
              .join('')}
          </div>
        </section>

        ${
          stats.topScoreCards.length
            ? `<section class="ap-section ap-section--card">
                <h4>综合评分 TOP ${stats.topScoreCards.length}</h4>
                <div class="ap-records-grid">
                  ${stats.topScoreCards
                    .map((m, idx) =>
                      cardBtn(m.key, `第 ${idx + 1} 名`, `评分 ${m.score} · ${m.nation}`, m.tier),
                    )
                    .join('')}
                </div>
              </section>`
            : ''
        }

        ${
          recordsHtml.length
            ? `<section class="ap-section ap-section--card">
                <h4>馆藏之最</h4>
                <div class="ap-records-grid">${recordsHtml.join('')}</div>
              </section>`
            : ''
        }
      </div>
    </div>`,
    null,
    {
      size: 'wide',
      kind: 'archive',
      headerExtra: `<span class="dialog-head-pill">Lv.${number(stats.level)} · ${number(stats.totalCards)} 张收录</span>`,
    },
  );

  if (getLang() !== 'zh') trNode(byId('dialogBody'));
}

export function bindArchiveProfileEvents(): void {
  app.hooks.showArchiveProfile = showArchiveProfile;

  document.getElementById('deskHud')?.addEventListener('click', showArchiveProfile);
  document.getElementById('homeCount')?.addEventListener('click', showArchiveProfile);

  byId('dialogBody').addEventListener('click', (event) => {
    const target = event.target as Element;
    if (target.closest('[data-archive-open-account]')) {
      app.hooks.openAccountDialog();
      return;
    }
    const cardBtn = target.closest<HTMLButtonElement>('[data-archive-card]');
    if (!cardBtn) return;
    const key = cardBtn.dataset.archiveCard!;
    sfx('flip');
    getDialog().close();
    renderPerson(loadCollectedPerson(key), 'binder');
  });
}
