import {
  BLESSING_COST,
  BLESSING_DEFS,
  BLESSING_TIER_ODDS,
  getBlessingDef,
  needsOverwriteConfirm,
  rollBlessing,
  type BlessingDef,
} from '@/core/blessings';
import { getLang, tr } from '@/core/i18n';
import { safe } from '@/core/person';
import { number } from '@/core/rng';
import { save, storeSave } from '@/core/store';
import { MARKET_UNLOCK_LEVEL } from '@/data/packs';
import { panFromElement, sfx } from '@/render/audio';
import { floatDots } from '@/render/effects';
import { app } from '@/ui/appContext';
import { getDialog, openDialog, setDialogHeaderExtra } from '@/ui/dialog';
import { trNode } from '@/ui/i18nDom';

const DIALOG_KIND = 'blessing';

let armedOverwrite = false;
let armedTimer: ReturnType<typeof setTimeout> | 0 = 0;
let poolTierFilter: 0 | 1 | 2 | 3 | 4 = 0;
let spriteSvgSeq = 0;

function blessingUnlocked(): boolean {
  return save.level.lv >= MARKET_UNLOCK_LEVEL;
}

function disarmOverwrite(): void {
  if (armedTimer) {
    clearTimeout(armedTimer);
    armedTimer = 0;
  }
  armedOverwrite = false;
}

interface SpritePalette {
  hi: string;
  mid: string;
  shade: string;
  rim: string;
  aura: string;
  wingA: string;
  wingB: string;
  gemA: string;
  gemB: string;
  crown: string;
}

const SPRITE_PALETTES: Record<number, SpritePalette> = {
  0: {
    hi: '#ffffff',
    mid: '#e6f3ff',
    shade: '#a9cef4',
    rim: '#fff5cf',
    aura: '#6ebeff',
    wingA: '#ffffff',
    wingB: '#bfe6ff',
    gemA: '#fff8c9',
    gemB: '#ffb732',
    crown: '#ffd44d',
  },
  1: {
    hi: '#f7fcff',
    mid: '#b8e0ff',
    shade: '#5ca4f2',
    rim: '#d4f6ff',
    aura: '#2f7bff',
    wingA: '#f0f9ff',
    wingB: '#7ec4ff',
    gemA: '#e0f7ff',
    gemB: '#2563eb',
    crown: '#ffe066',
  },
  2: {
    hi: '#fef8ff',
    mid: '#dfc2ff',
    shade: '#9c6ae8',
    rim: '#ffd9f2',
    aura: '#9333ea',
    wingA: '#faf0ff',
    wingB: '#cca3ff',
    gemA: '#ffe4f7',
    gemB: '#9333ea',
    crown: '#ffd44d',
  },
  3: {
    hi: '#fffef5',
    mid: '#ffe48f',
    shade: '#e89d24',
    rim: '#fff9cf',
    aura: '#f59e0b',
    wingA: '#fffdf0',
    wingB: '#ffd466',
    gemA: '#fffbe0',
    gemB: '#ff6b00',
    crown: '#ffae19',
  },
  4: {
    hi: '#fffaff',
    mid: '#ffc6e8',
    shade: '#9f75ff',
    rim: '#9ef7ff',
    aura: '#ec4899',
    wingA: '#fff0fb',
    wingB: '#9ae6ff',
    gemA: '#ffffff',
    gemB: '#ff3d8b',
    crown: '#ffe15a',
  },
};

/** Multi-layered 3D-shaded porcelain/crystal Blessing Sprite figurine SVG. */
function blessingSpriteSvg(tier: number): string {
  const p = SPRITE_PALETTES[tier] ?? SPRITE_PALETTES[0];
  const id = `bs${++spriteSvgSeq}`;
  return `<svg class="blessing-svg tier-${tier}" viewBox="0 0 112 118" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="${id}Aura" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${p.aura}" stop-opacity=".5"/>
        <stop offset="60%" stop-color="${p.aura}" stop-opacity=".16"/>
        <stop offset="100%" stop-color="${p.aura}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="${id}Body" cx="35%" cy="27%" r="68%" fx="32%" fy="22%">
        <stop offset="0%" stop-color="${p.hi}"/>
        <stop offset="46%" stop-color="${p.mid}"/>
        <stop offset="86%" stop-color="${p.shade}"/>
        <stop offset="100%" stop-color="${p.rim}"/>
      </radialGradient>
      <radialGradient id="${id}Ear" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stop-color="${p.hi}"/>
        <stop offset="65%" stop-color="${p.mid}"/>
        <stop offset="100%" stop-color="${p.shade}"/>
      </radialGradient>
      <linearGradient id="${id}WingL" x1="8" y1="36" x2="36" y2="78" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="${p.wingA}" stop-opacity=".95"/>
        <stop offset="100%" stop-color="${p.wingB}" stop-opacity=".75"/>
      </linearGradient>
      <linearGradient id="${id}WingR" x1="104" y1="36" x2="76" y2="78" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="${p.wingA}" stop-opacity=".95"/>
        <stop offset="100%" stop-color="${p.wingB}" stop-opacity=".75"/>
      </linearGradient>
      <linearGradient id="${id}Gem" x1="48" y1="68" x2="64" y2="92" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="${p.gemA}"/>
        <stop offset="100%" stop-color="${p.gemB}"/>
      </linearGradient>
      <linearGradient id="${id}Crown" x1="56" y1="8" x2="56" y2="30" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="42%" stop-color="${p.crown}"/>
        <stop offset="100%" stop-color="${p.gemB}"/>
      </linearGradient>
      <filter id="${id}Drop" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="5" stdDeviation="4" flood-color="#2b1d42" flood-opacity=".24"/>
      </filter>
    </defs>

    <!-- Soft volumetric aura behind the figurine -->
    <circle class="bs-aura" cx="56" cy="60" r="46" fill="url(#${id}Aura)"/>

    <!-- Translucent layered fairy wings (upper + lower pairs) -->
    <g class="bs-wing bs-wing--l">
      <path d="M35 55C14 39 5 48 11 60c4 8 15 9 23 3Z" fill="url(#${id}WingL)" stroke="#2b1d42" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M35 64C18 65 13 75 20 82c5 5 14 2 17-7Z" fill="url(#${id}WingL)" stroke="#2b1d42" stroke-width="2" stroke-linejoin="round"/>
      <path d="M16 54c5 2 10 4 15 4" stroke="#ffffffcc" stroke-width="1.6" stroke-linecap="round"/>
    </g>
    <g class="bs-wing bs-wing--r">
      <path d="M77 55c21-16 30-7 24 5-4 8-15 9-23 3Z" fill="url(#${id}WingR)" stroke="#2b1d42" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M77 64c17 1 22 11 15 18-5 5-14 2-17-7Z" fill="url(#${id}WingR)" stroke="#2b1d42" stroke-width="2" stroke-linejoin="round"/>
      <path d="M96 54c-5 2-10 4-15 4" stroke="#ffffffcc" stroke-width="1.6" stroke-linecap="round"/>
    </g>

    <!-- Main 3D sculpted spirit figurine -->
    <g filter="url(#${id}Drop)">
      <!-- Cute spirit tufts / bunny-star ears -->
      <path d="M38 35c-5-11-1-17 6-12 4 3 6 7 7 11" fill="url(#${id}Ear)" stroke="#2b1d42" stroke-width="2.3" stroke-linejoin="round"/>
      <path d="M74 35c5-11 1-17-6-12-4 3-6 7-7 11" fill="url(#${id}Ear)" stroke="#2b1d42" stroke-width="2.3" stroke-linejoin="round"/>

      <!-- Spherical 3D body -->
      <path class="bs-body" d="M56 29c16.8 0 27 12.2 27 29.2 0 14.5-6.6 25.4-16.2 30.8-3.4 1.9-6.6 4.6-10.8 4.6s-7.4-2.7-10.8-4.6C35.6 83.6 29 72.7 29 58.2 29 41.2 39.2 29 56 29Z" fill="url(#${id}Body)" stroke="#2b1d42" stroke-width="2.6"/>

      <!-- 3D Glossy specular highlight + warm underside rim glow -->
      <ellipse cx="44" cy="41" rx="8.5" ry="4.6" transform="rotate(-24 44 41)" fill="#ffffff" opacity=".82"/>
      <circle cx="38" cy="49" r="2.2" fill="#ffffff" opacity=".72"/>
      <path d="M40 84c5 4 11 5.5 16 5.5s11-1.5 16-5.5" stroke="#ffffffb0" stroke-width="2.4" stroke-linecap="round"/>

      <!-- Expressive glossy eyes (with blink animation) -->
      <g class="bs-eyes">
        <ellipse cx="45.5" cy="56" rx="4.2" ry="4.8" fill="#25173b"/>
        <ellipse cx="66.5" cy="56" rx="4.2" ry="4.8" fill="#25173b"/>
        <circle cx="44" cy="54.2" r="1.7" fill="#ffffff"/>
        <circle cx="65" cy="54.2" r="1.7" fill="#ffffff"/>
        <circle cx="47.2" cy="57.6" r=".85" fill="#ffffffcc"/>
        <circle cx="68.2" cy="57.6" r=".85" fill="#ffffffcc"/>
      </g>

      <!-- Rosy cheeks & gentle smile -->
      <ellipse cx="38.2" cy="61.5" rx="4.4" ry="2.2" fill="#ff7fa3" opacity=".62"/>
      <ellipse cx="73.8" cy="61.5" rx="4.4" ry="2.2" fill="#ff7fa3" opacity=".62"/>
      <path d="M51.5 62.2c2.2 2.4 6.8 2.4 9 0" stroke="#2b1d42" stroke-width="2.2" stroke-linecap="round"/>

      <!-- Faceted 3D blessing crystal held by tiny rounded paws -->
      <g class="bs-gem">
        <path d="M56 68.5 65 77.5 56 89.5 47 77.5Z" fill="url(#${id}Gem)" stroke="#2b1d42" stroke-width="2" stroke-linejoin="round"/>
        <path d="M56 68.5 60.5 77.5 56 89.5 51.5 77.5Z" fill="#ffffff52"/>
        <path d="M47 77.5h18" stroke="#ffffff99" stroke-width="1.3"/>
      </g>
      <ellipse cx="44.8" cy="76.2" rx="4.8" ry="3.6" transform="rotate(-18 44.8 76.2)" fill="url(#${id}Ear)" stroke="#2b1d42" stroke-width="2"/>
      <ellipse cx="67.2" cy="76.2" rx="4.8" ry="3.6" transform="rotate(18 67.2 76.2)" fill="url(#${id}Ear)" stroke="#2b1d42" stroke-width="2"/>
    </g>

    <!-- Floating star crown hovering above head -->
    <g class="bs-crown">
      <ellipse cx="56" cy="21" rx="13" ry="3.6" stroke="${p.crown}" stroke-width="2.2" opacity=".88"/>
      <path d="M56 5.5c1.3 5.5 3.6 7.8 9.2 9.2-5.6 1.3-7.9 3.6-9.2 9.2-1.3-5.6-3.6-7.9-9.2-9.2 5.6-1.4 7.9-3.7 9.2-9.2Z" fill="url(#${id}Crown)" stroke="#2b1d42" stroke-width="1.9" stroke-linejoin="round"/>
      <circle cx="56" cy="14.7" r="1.8" fill="#ffffff"/>
    </g>

    <!-- Tiny floating stardust sparkles -->
    <circle class="bs-spark" cx="92" cy="28" r="2.8" fill="${p.crown}" stroke="#2b1d42" stroke-width="1.3"/>
    <circle class="bs-spark bs-spark--2" cx="20" cy="32" r="2.2" fill="#ffffff" stroke="#2b1d42" stroke-width="1.2"/>
  </svg>`;
}

/** 3D stage wrapping the sculpted figurine with true front/back split orbital rings & levitation shadow. */
function blessing3dStageHtml(tier: number): string {
  return `<span class="blessing-3d-stage tier-${tier}">
    <i class="bs-ring bs-ring--back" aria-hidden="true"></i>
    <i class="bs-orb bs-orb--1" aria-hidden="true"></i>
    <i class="bs-orb bs-orb--2" aria-hidden="true"></i>
    <span class="bs-figure">${blessingSpriteSvg(tier)}</span>
    <i class="bs-ring bs-ring--front" aria-hidden="true"></i>
    <i class="bs-shadow" aria-hidden="true"></i>
  </span>`;
}

export function renderBlessingSprite(): void {
  const anchor = document.getElementById('blessingAnchor');
  const btn = document.getElementById('blessingSprite') as HTMLButtonElement | null;
  if (!anchor || !btn) return;

  const unlocked = blessingUnlocked();
  anchor.hidden = !unlocked;
  if (!unlocked) return;

  const active = save.blessing;
  const def = active ? getBlessingDef(active.id) : null;
  const tier = def?.tier ?? 0;
  const sig = `${active?.id ?? 'none'}|${active?.remaining ?? 0}|${save.chronicles ?? 0}|${getLang()}`;
  if (btn.dataset.sig === sig) return;
  btn.dataset.sig = sig;

  btn.className = `blessing-sprite tier-${tier}${def ? ' is-active' : ''}`;
  const label = def
    ? `${tr('祝福精灵')}：${tr(def.name)}（${tr('剩余')} ${active!.remaining}）`
    : `${tr('祝福精灵')} · ${BLESSING_COST} ${tr('史料')}`;
  btn.setAttribute('aria-label', label);
  btn.title = def ? `${tr(def.name)}：${tr(def.shortEffect)}` : tr('点击消耗史料向精灵祈求抽卡祝福');

  btn.innerHTML = `<span class="blessing-sprite-art">${blessing3dStageHtml(tier)}</span>
    <span class="blessing-sprite-pill">
      ${
        def
          ? `<span class="rarity ${def.tierKey}">${def.tierKey}</span><strong>${safe(def.name)}</strong><em>${active!.remaining}/${active!.total}</em>`
          : `<strong>祝福精灵</strong><em>${BLESSING_COST} 史料</em>`
      }
    </span>`;
  if (getLang() !== 'zh') trNode(btn);
}

function headerExtraHtml(): string {
  return `<span class="dialog-head-pill blessing-head-pill">✦ 史料 ${number(save.chronicles ?? 0)}</span>`;
}

function blessingPoolItemHtml(def: BlessingDef, isActive: boolean): string {
  return `<li class="blessing-pool-item tier-${def.tier}${isActive ? ' is-current' : ''}">
    <div class="bpi-head">
      <span class="rarity ${def.tierKey}">${def.tierKey}</span>
      <strong>${safe(def.name)}</strong>
      <small>${def.packs} 包</small>
    </div>
    <div class="bpi-effect-row">
      <span class="bpi-effect">${safe(def.shortEffect)}</span>
      ${isActive ? '<i class="bpi-now">✦ 生效中</i>' : ''}
    </div>
    <p class="bpi-desc">${safe(def.description)}</p>
  </li>`;
}

function blessingDialogHtml(justRolled = false): string {
  const chronicles = save.chronicles ?? 0;
  const canAfford = chronicles >= BLESSING_COST;
  const active = save.blessing;
  const def = active ? getBlessingDef(active.id) : null;
  const pct = active && def ? Math.max(0, Math.min(100, Math.round((active.remaining / active.total) * 100))) : 0;

  const altarHtml = def && active
    ? `<div class="blessing-altar-card tier-${def.tier}${justRolled ? ' is-fresh' : ''}">
        <div class="blessing-altar-top">
          <span class="rarity ${def.tierKey}">${def.tierKey}</span>
          <span class="bac-rem">剩余 ${active.remaining} / ${active.total} 包</span>
        </div>
        <div class="bac-art bac-art--altar">${blessing3dStageHtml(def.tier)}</div>
        <strong class="bac-name">${safe(def.name)}</strong>
        <span class="bac-short-chip">${safe(def.shortEffect)}</span>
        <p class="bac-desc">${safe(def.description)}</p>
        <div class="bac-bar" role="progressbar" aria-valuenow="${active.remaining}" aria-valuemax="${active.total}" aria-label="祝福剩余包数">
          <i style="width:${pct}%"></i>
        </div>
        <small class="bac-tip"><span aria-hidden="true">✦</span> ${safe(def.bestWith)}</small>
      </div>`
    : `<div class="blessing-altar-card blessing-altar-card--empty">
        <div class="blessing-altar-top">
          <span class="bac-rem">尚未祈愿</span>
        </div>
        <div class="bac-art bac-art--altar">${blessing3dStageHtml(0)}</div>
        <strong class="bac-name">星光祝福祭坛</strong>
        <p class="bac-desc">消耗史料向祝福精灵祈愿，可随机获得高阶出率翻倍、每包多开 +1/+2 张卡、概率返包、额外宝箱或双倍拓片等加护。</p>
        <small class="bac-tip"><span aria-hidden="true">✦</span> 共 ${BLESSING_DEFS.length} 种祝福可刷取</small>
      </div>`;

  const btnText = !canAfford
    ? `史料不足（需 ${BLESSING_COST} 史料）`
    : armedOverwrite
      ? '确认覆盖当前高阶祝福？再点一次'
      : def
        ? `花费 ${BLESSING_COST} 史料 · 重新祈愿（覆盖当前）`
        : `花费 ${BLESSING_COST} 史料 · 祈求祝福`;

  const filteredDefs =
    poolTierFilter === 0 ? BLESSING_DEFS : BLESSING_DEFS.filter((item) => item.tier === poolTierFilter);

  const filterButtons = [
    `<button type="button" class="bo-filter${poolTierFilter === 0 ? ' is-on' : ''}" data-blessing-tier="0" aria-pressed="${poolTierFilter === 0}">全部 <em>${BLESSING_DEFS.length}</em></button>`,
    ...BLESSING_TIER_ODDS.map(
      (o) =>
        `<button type="button" class="bo-filter ${o.key}${poolTierFilter === o.tier ? ' is-on' : ''}" data-blessing-tier="${o.tier}" aria-pressed="${poolTierFilter === o.tier}">${o.key} <em>${o.pct}%</em></button>`,
    ),
  ].join('');

  return `<div class="blessing-dialog blessing-dialog--wide">
    <div class="blessing-col blessing-col--altar">
      ${altarHtml}
      <div class="blessing-action-row">
        <button type="button" class="claim blessing-roll-btn${armedOverwrite ? ' is-armed' : ''}" data-blessing-roll${canAfford ? '' : ' disabled'}>
          <span>${btnText}</span>
        </button>
        <p class="blessing-rule-note">单槽覆盖不叠加 · 永不连续重复 · 前世/同名包不消耗</p>
      </div>
    </div>
    <div class="blessing-col blessing-col--pool">
      <div class="blessing-pool-head">
        <strong>祝福图鉴池</strong>
        <div class="blessing-filter-row" role="group" aria-label="按品质筛选祝福">${filterButtons}</div>
      </div>
      <div class="blessing-pool-scroll">
        <ul class="blessing-pool-grid">
          ${filteredDefs.map((item) => blessingPoolItemHtml(item, active?.id === item.id)).join('')}
        </ul>
      </div>
    </div>
  </div>`;
}

function isBlessingDialogOpen(): boolean {
  const dialog = getDialog();
  return dialog.open && dialog.dataset.kind === DIALOG_KIND;
}

function paintBlessingDialog(justRolled = false): void {
  const body = document.getElementById('dialogBody');
  if (!body) return;
  body.innerHTML = blessingDialogHtml(justRolled);
  setDialogHeaderExtra(headerExtraHtml());
  if (getLang() !== 'zh') {
    trNode(body);
    const extra = document.getElementById('dialogHeadExtra');
    if (extra) trNode(extra);
  }
}

export function showBlessingDialog(): void {
  if (app.opening || app.batchOpening || app.chestBusy || !blessingUnlocked()) return;
  disarmOverwrite();
  poolTierFilter = 0;
  openDialog('祝福精灵', blessingDialogHtml(false), null, {
    size: 'wide',
    kind: DIALOG_KIND,
    headerExtra: headerExtraHtml(),
  });
  const body = document.getElementById('dialogBody');
  if (body && getLang() !== 'zh') {
    trNode(body);
    const extra = document.getElementById('dialogHeadExtra');
    if (extra) trNode(extra);
  }
}

function onRollBlessing(btn: HTMLButtonElement): void {
  const chronicles = save.chronicles ?? 0;
  if (chronicles < BLESSING_COST) {
    sfx('softDeny', 0, null, { pan: panFromElement(btn) });
    return;
  }
  if (needsOverwriteConfirm(save.blessing) && !armedOverwrite) {
    armedOverwrite = true;
    sfx('tick', 0, null, { pan: panFromElement(btn) });
    paintBlessingDialog(false);
    armedTimer = setTimeout(() => {
      armedTimer = 0;
      if (armedOverwrite) {
        armedOverwrite = false;
        if (isBlessingDialogOpen()) paintBlessingDialog(false);
      }
    }, 3500);
    return;
  }

  disarmOverwrite();
  const prevId = save.blessing?.id ?? null;
  const next = rollBlessing(prevId);
  const def = getBlessingDef(next.id)!;

  save.chronicles = Math.max(0, chronicles - BLESSING_COST);
  save.blessing = next;
  app.hooks.invalidatePendingForBlessing();
  storeSave();
  renderBlessingSprite();
  if (app.screen === 'workshop') app.hooks.renderWorkshop();

  const rect = btn.getBoundingClientRect();
  if (rect.width) {
    floatDots(rect.x + rect.width / 2, rect.y + rect.height / 2, def.tier, 16 + def.tier * 6, 48 + def.tier * 10);
  }
  sfx('spreadFlip', def.tier, null, { pan: panFromElement(btn) });
  paintBlessingDialog(true);
}

export function bindBlessingEvents(): void {
  app.hooks.renderBlessing = renderBlessingSprite;

  const spriteBtn = document.getElementById('blessingSprite');
  spriteBtn?.addEventListener('click', () => {
    if (app.opening || app.batchOpening || app.chestBusy || getDialog().open) return;
    sfx('tick');
    showBlessingDialog();
  });
  // Subtle 3D figurine cursor-tracking tilt on desktop hover
  spriteBtn?.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const rect = spriteBtn.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    spriteBtn.style.setProperty('--bs-ry', `${(nx * 14).toFixed(1)}deg`);
    spriteBtn.style.setProperty('--bs-rx', `${(-ny * 10).toFixed(1)}deg`);
  });
  spriteBtn?.addEventListener('pointerleave', () => {
    spriteBtn.style.removeProperty('--bs-ry');
    spriteBtn.style.removeProperty('--bs-rx');
  });

  const dialog = getDialog();
  dialog.addEventListener('close', disarmOverwrite);
  dialog.addEventListener('click', (event) => {
    if (!isBlessingDialogOpen()) return;
    const target = event.target as Element;
    const tierBtn = target.closest<HTMLButtonElement>('[data-blessing-tier]');
    if (tierBtn) {
      const nextTier = Number(tierBtn.dataset.blessingTier) as 0 | 1 | 2 | 3 | 4;
      if (poolTierFilter !== nextTier) {
        poolTierFilter = nextTier;
        sfx('tick');
        paintBlessingDialog(false);
      }
      return;
    }
    const btn = target.closest<HTMLButtonElement>('[data-blessing-roll]');
    if (btn) onRollBlessing(btn);
  });

  document.addEventListener('langchange', () => {
    renderBlessingSprite();
    if (isBlessingDialogOpen()) paintBlessingDialog(false);
  });

  renderBlessingSprite();
}
