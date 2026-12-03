import type { AttributeValue, Person } from '@/types/game';
import {
  birthLabel,
  calendar,
  loadPerson,
  nameOf,
  safe,
  scorePlacement,
  validKey,
} from '@/core/person';
import { ABILITIES, RARITIES } from '@/data/abilities';
import { applyWish } from '@/data/wishes';
import { portrait, syncPortraitLoop } from '@/render/pixelPortrait';
import { app } from '@/ui/appContext';
import type { AdminUserCollection } from './api';

export interface HydratedAdminCard {
  key: string;
  person: Person;
  displayName: string;
  originalName: string;
  isFavorite: boolean;
  isGifted: boolean;
  grade: string;
  yearLabel: string;
}

const RADAR_SLOPE = Math.sqrt(3) / 2;
const RADAR_DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [RADAR_SLOPE, -0.5],
  [RADAR_SLOPE, 0.5],
  [0, 1],
  [-RADAR_SLOPE, 0.5],
  [-RADAR_SLOPE, -0.5],
];
const RADAR_ORDER = [0, 1, 2, 3, 5, 4];
const RADAR_LABELS: ReadonlyArray<readonly [number, number]> = [
  [120, 11],
  [208, 52],
  [208, 116],
  [120, 156],
  [32, 116],
  [32, 52],
];

export function hydrateAdminCollection(collection: AdminUserCollection | undefined): HydratedAdminCard[] {
  if (!collection || !Array.isArray(collection.keys)) return [];
  const favSet = new Set(collection.favorites ?? []);
  const giftSet = new Set(collection.gifted ?? []);
  const out: HydratedAdminCard[] = [];

  for (const key of collection.keys) {
    if (!validKey(key)) continue;
    try {
      const base = loadPerson(key);
      const wishId = collection.cardWishes?.[key];
      const person = wishId ? applyWish(base, wishId) : base;
      const displayName = nameOf(person, collection.nameOverrides ?? {});
      const grade = RARITIES[Math.max(0, Math.min(4, person.tier))]?.key ?? 'N';
      out.push({
        key,
        person,
        displayName,
        originalName: person.name,
        isFavorite: favSet.has(key),
        isGifted: giftSet.has(key),
        grade,
        yearLabel: calendar(person.year),
      });
    } catch {}
  }

  out.sort((a, b) => b.person.tier - a.person.tier || b.person.score - a.person.score);
  return out;
}

export function hydrateSingleCard(key: string, collection?: AdminUserCollection): HydratedAdminCard | null {
  if (!validKey(key)) return null;
  try {
    const base = loadPerson(key);
    const wishId = collection?.cardWishes?.[key];
    const person = wishId ? applyWish(base, wishId) : base;
    const displayName = nameOf(person, collection?.nameOverrides ?? {});
    const grade = RARITIES[Math.max(0, Math.min(4, person.tier))]?.key ?? 'N';
    return {
      key,
      person,
      displayName,
      originalName: person.name,
      isFavorite: Boolean(collection?.favorites?.includes(key)),
      isGifted: Boolean(collection?.gifted?.includes(key)),
      grade,
      yearLabel: calendar(person.year),
    };
  } catch {
    return null;
  }
}

export function paintAdminPortrait(canvas: HTMLCanvasElement, person: Person): void {
  try {
    app.screen = 'binder';
    portrait(canvas, person);
  } catch {}
}

export function stopAdminPortraits(): void {
  app.screen = 'home';
  syncPortraitLoop();
}

function renderRadarSvg(attributes: AttributeValue[]): string {
  const ordered = RADAR_ORDER.map((idx) => attributes[idx]);
  const peak = Math.max(...ordered.map((a) => a.score));
  const full = peak > 100 ? 44 : 56;
  const reach = (score: number) =>
    score <= 100 ? (full * Math.max(0, score)) / 100 : full + (56 - full) * Math.min(1, (score - 100) / 80);

  const pt = (axis: number, score: number): [number, number] => {
    const [dx, dy] = RADAR_DIRS[axis];
    const r = reach(score);
    return [120 + dx * r, 82 + dy * r];
  };

  const ring = (v: number) => RADAR_DIRS.map((_, i) => pt(i, v).map((n) => n.toFixed(1)).join(',')).join(' ');
  const grids = [25, 50, 75, 100]
    .map((v) => `<polygon class="adm-radar-grid${v === 100 ? ' is-limit' : ''}" points="${ring(v)}"/>`)
    .join('');
  const axes = RADAR_DIRS.map((_, i) => {
    const [x, y] = pt(i, Math.max(100, ordered[i].score));
    return `<line class="adm-radar-axis" x1="120" y1="82" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>`;
  }).join('');
  const poly = ordered.map((a, i) => pt(i, a.score).map((n) => n.toFixed(1)).join(',')).join(' ');
  const dots = ordered
    .map((a, i) => {
      const [x, y] = pt(i, a.score);
      const gk = RARITIES[a.tier]?.key ?? 'N';
      return `<circle class="adm-radar-dot ${gk}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${a.tier ? 3.5 : 2.5}"/>`;
    })
    .join('');
  const labels = ordered
    .map((a, i) => {
      const [lx, ly] = RADAR_LABELS[i];
      const gk = RARITIES[a.tier]?.key ?? 'N';
      return `<text x="${lx}" y="${ly}" text-anchor="middle" class="adm-radar-label ${gk}">${safe(a.name)} ${a.score}</text>`;
    })
    .join('');

  return `<svg viewBox="0 0 240 166" class="adm-radar-svg" aria-label="六维属性雷达图">
    ${grids}
    ${axes}
    <polygon class="adm-radar-area" points="${poly}"/>
    ${dots}
    ${labels}
  </svg>`;
}

function plainSerial(id: number): string {
  return `NO. ${String(id).padStart(11, '0')}`;
}

function plainAge(months: number): string {
  if (months < 12) return `${months}个月`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return `${years}岁${rest ? `${rest}个月` : ''}`;
}

function plainRemaining(months: number): string {
  if (months < 12) return `${months}个月`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return `${years}年${rest ? `${rest}个月` : ''}`;
}

export function renderCardInspectorHtml(entry: HydratedAdminCard): string {
  const p = entry.person;
  const rarity = RARITIES[Math.max(0, Math.min(4, p.tier))] ?? RARITIES[0];
  const placement = scorePlacement(p.score);
  const beatPct = ((placement.below * 100) / placement.total).toFixed(2);
  const ageText = plainAge(p.age);
  const remText =
    p.remaining === null || p.life === null
      ? '仍在世'
      : `余生 ${plainRemaining(p.remaining)} / 寿数 ${plainAge(p.life)}`;
  const birthText = birthLabel(p);
  const renamed = entry.displayName !== entry.originalName;

  const talentsHtml =
    p.tags.length > 0
      ? p.tags
          .map((t) => {
            const def = ABILITIES[t.i];
            if (!def) return '';
            const gk = RARITIES[Math.max(0, Math.min(4, t.tier))]?.key ?? 'N';
            return `<div class="adm-talent-chip ${gk}" title="${safe(def.description)}">
              <span class="adm-r-pill ${gk}">${gk}</span>
              <strong>${safe(def.name)}</strong>
              <small>${safe(def.description)}</small>
            </div>`;
          })
          .filter(Boolean)
          .join('')
      : `<p class="adm-muted-note">未触发特殊天赋词条</p>`;

  return `<div class="adm-card-inspector">
    <div class="adm-ci-topbar">
      <button type="button" class="adm-btn adm-btn--sm" data-adm-ci-back>← 返回玩家图鉴</button>
      <span class="adm-ci-serial">编号 ${safe(plainSerial(p.id))} · Key ${safe(entry.key)}</span>
    </div>

    <div class="adm-ci-hero rarity-frame ${entry.grade}">
      <div class="adm-ci-canvas-box">
        <canvas width="180" height="104" data-adm-ci-canvas="${safe(entry.key)}" aria-hidden="true"></canvas>
      </div>
      <div class="adm-ci-summary">
        <div class="adm-ci-badges">
          <span class="adm-r-pill ${entry.grade}">${entry.grade} · ${safe(rarity.label)}</span>
          ${p.historical ? `<span class="adm-tag adm-tag--famous">历史名人 · ${safe(p.historical.category)}</span>` : ''}
          ${entry.isFavorite ? `<span class="adm-tag adm-tag--fav">♥ 玩家已收藏</span>` : ''}
          ${entry.isGifted ? `<span class="adm-tag adm-tag--gift">🎁 获赠拓片</span>` : ''}
        </div>
        <h3>${safe(entry.displayName)}${renamed ? `<small class="adm-ci-orig">原名：${safe(entry.originalName)}</small>` : ''}</h3>
        <p class="adm-ci-sub">${safe(p.role || p.historical?.occupation || '时代行者')} · ${safe(p.nation || p.place)}（${safe(p.region)}）</p>
        <div class="adm-ci-meta-grid">
          <div><span>所处年代</span><b>${safe(entry.yearLabel)} · ${safe(p.era)}</b></div>
          <div><span>综合评分</span><b>${p.score} 分（超越 ${beatPct}%）</b></div>
          <div><span>当时年龄</span><b>${safe(ageText)}（${safe(birthText)}生）</b></div>
          <div><span>余生 / 寿数</span><b>${safe(remText)}</b></div>
        </div>
        ${p.wish ? `<div class="adm-ci-wish">人生愿望：「${safe(p.wish)}」</div>` : ''}
      </div>
    </div>

    <div class="adm-ci-lower">
      <div class="adm-ci-box">
        <h4>六维属性分布</h4>
        ${renderRadarSvg(p.attributes)}
        <div class="adm-ci-attr-list">
          ${p.attributes
            .map((a) => {
              const gk = RARITIES[Math.max(0, Math.min(4, a.tier))]?.key ?? 'N';
              return `<div class="adm-ci-attr-item">
                <span>${safe(a.name)}</span>
                <b>${a.score}</b>
                <em class="adm-r-pill ${gk}">${gk}</em>
              </div>`;
            })
            .join('')}
        </div>
      </div>

      <div class="adm-ci-box">
        <h4>天赋与技艺词条（${p.tags.length}）</h4>
        <div class="adm-talent-list">${talentsHtml}</div>
      </div>
    </div>
  </div>`;
}
