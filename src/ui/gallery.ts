import { portrait } from '@/render/pixelPortrait';
import { getAuthState } from '@/cloud/client';
import { tr } from '@/core/i18n';
import { weekOf, themeOf, themes, century } from '@/core/exhibitions';
import { ERA_DEFS } from '@/core/collections';
import { loadCollectedPerson, save, storeSave } from '@/core/store';
import { calendar, safe, nameOf, personKey } from '@/core/person';
import type { Person } from '@/types/game';

const title = (p: Person) => safe(nameOf(p, save.nameOverrides));
const info = (p: Person) => `${title(p)} · ${tr(calendar(p.birth))} · ${safe(tr(p.region))}`;
const button = (label: string, action: string) =>
  `<button type="button" class="tf-pill" data-act="${action}">${label}</button>`;
const rules = ['同一世纪 · 至少两个地区 · 至少一位普通人', '来自三个不同地区', '来自三个不同时代'];
function catalogue() {
  const people = new Map<number, Person>();
  for (const key of save.keys) {
    const id = Number(key.split(':')[0]);
    if (!people.has(id)) people.set(id, loadCollectedPerson(key));
  }
  return [...people.values()];
}
export function renderGallery(host: HTMLElement, helpfulOnly = false) {
  const week = weekOf(),
    theme = themeOf(week),
    gallery = save.gallery;
  const cards = [
    ...(gallery.draft?.week === week ? gallery.draft.cards : (gallery.shows[week]?.cards ?? [])),
  ];
  const selected = cards.map(loadCollectedPerson);
  const regions = new Set(selected.map((p) => p.region)).size;
  const valid =
    cards.length === 3 &&
    [
      new Set(selected.map((p) => century(p.birth))).size === 1 &&
        regions >= 2 &&
        selected.some((p) => !p.historical),
      regions === 3,
      new Set(selected.map((p) => ERA_DEFS.find((e) => e.match(p.birth))?.id)).size === 3,
    ][theme];
  const era = (p: Person) => ERA_DEFS.find((e) => e.match(p.birth))?.id;
  const helps = (p: Person) => {
    if (!selected.length) return true;
    if (theme === 2) return selected.every((s) => era(s) !== era(p));
    if (theme === 1) return selected.every((s) => s.region !== p.region);
    return (
      selected.every((s) => century(s.birth) === century(p.birth)) &&
      (selected.length === 1 ||
        ((regions > 1 || selected[0].region !== p.region) &&
          (!p.historical || selected.some((s) => !s.historical))))
    );
  };
  const options = catalogue().filter(
    (p) => !selected.some((s) => s.id === p.id) && (!helpfulOnly || helps(p)),
  );
  const auth = getAuthState();
  const visibility = auth.user && auth.profile?.archivePublic ? '完成后将随公开图鉴展示' : '当前仅自己可见';

  host.innerHTML = `<section class="gallery-exhibit"><h3>${tr(themes[theme])}</h3><p>${week} · ${tr(rules[theme])}</p>
  <label><input type="checkbox" data-helpful ${helpfulOnly ? 'checked' : ''}>仅看符合条件的藏品</label><ol>${selected.map((p, i) => `<li>${info(p)} ${button('撤下', String(i))}</li>`).join('')}</ol>
  ${cards.length < 3 && options.length ? `<select aria-label="选择展品">${options.map((p) => `<option value="${personKey(p)}">${info(p)}</option>`).join('')}</select>${button('加入展位', 'add')}` : ''}
  <p>${cards.length} / 3 · ${tr(valid ? '条件已满足' : '布展中')}</p>
  <small>${tr(visibility)}</small><button class="tf-pill" data-act="finish" ${valid ? '' : 'disabled'}>完成布展</button></section>
  <h3>我的展章</h3>${Object.values(gallery.shows)
    .sort((a, b) => b.week.localeCompare(a.week))
    .map(
      (s) =>
        `<article><strong>${s.week} · ${tr(themes[themeOf(s.week)])}</strong><p>${s.cards.map((k) => info(loadCollectedPerson(k))).join(' ／ ')}</p></article>`,
    )
    .join('')}`;
  host.querySelector<HTMLInputElement>('[data-helpful]')!.onchange = (e) =>
    renderGallery(host, (e.target as HTMLInputElement).checked);
  host.querySelectorAll<HTMLElement>('[data-act]').forEach(
    (el) =>
      (el.onclick = () => {
        if (week !== weekOf()) return renderGallery(host);
        const act = el.dataset.act;
        if (act === 'add') cards.push(host.querySelector('select')!.value);
        else if (act === 'finish' && valid)
          gallery.shows[week] = { week, cards: [...cards], updated: Date.now() };
        else cards.splice(Number(act), 1);
        gallery.draft = { week, cards, updated: Date.now() };
        storeSave();
        renderGallery(host, helpfulOnly);
      }),
  );
}

export function mountQuiz(host: HTMLElement) {
  const panel = document.createElement('section');
  panel.className = 'timeline-quiz';
  host.prepend(panel);
  let streak = 0;
  function lobby() {
    panel.innerHTML = button('挑战一局', 'start');
    panel.querySelector('button')!.onclick = start;
  }
  function start() {
    const pool = catalogue();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const first = pool[0],
      second =
        pool.find((p) => p.birth !== first.birth && p.era !== first.era) ??
        pool.find((p) => p.birth !== first.birth);
    if (pool.length < 3 || !second) {
      panel.textContent = pool.length < 3 ? '需要收藏三位不同人物' : '目前藏品出生年份相同';
      return;
    }
    const era = (p: Person) => ERA_DEFS.find((e) => e.match(p.birth))?.id;
    const remaining = pool.filter((p) => p !== first && p !== second);
    const third = remaining.find((p) => era(p) !== era(first) && era(p) !== era(second)) ?? remaining[0];
    const people = [first, second, third];
    const order: number[] = [];
    function paint() {
      panel.innerHTML = `<h3>按出生时间从早到晚选择</h3>${people.map((p, i) => (order.includes(i) ? '' : button('<canvas width="112" height="58" data-quiz-face="' + i + '"></canvas>' + title(p) + ' · ' + safe(p.region) + ' · ' + safe(p.historical?.occupation || p.role || ''), String(i)))).join(' ')}
      <p>${order.map((i) => title(people[i])).join(' → ')}</p>${order.length ? button('撤回', 'undo') : ''} ${order.length === 3 ? button('揭晓', 'check') : ''} ${button('退出', 'quit')}`;
      panel
        .querySelectorAll<HTMLCanvasElement>('canvas')
        .forEach((c) => portrait(c, people[Number(c.dataset.quizFace)]));
      panel.querySelectorAll<HTMLElement>('button').forEach(
        (el) =>
          (el.onclick = () => {
            const act = el.dataset.act!;
            if (act === 'quit') {
              streak = 0;
              lobby();
              return;
            }
            if (act === 'check') {
              const ok = order.every((v, i) => !i || people[v].birth >= people[order[i - 1]].birth);
              streak = ok ? streak + 1 : 0;
              if (streak > save.gallery.best) {
                save.gallery.best = streak;
                storeSave();
              }
              const sorted = people.slice().sort((a, b) => a.birth - b.birth);
              panel.innerHTML = `<h3>${ok ? '答对了' : '正确顺序'}</h3>${sorted.map((p, i) => (i ? ` → ${tr('相隔')} ${p.birth - sorted[i - 1].birth} ${tr('年')} → ` : '') + info(p)).join('')}<p>${tr('连胜')} ${streak} · ${tr('最佳')} ${save.gallery.best}</p>${button('再来一局', 'again')}`;
              panel.querySelector('button')!.onclick = start;
              return;
            }
            if (act === 'undo') order.pop();
            else order.push(Number(act));
            paint();
          }),
      );
    }
    paint();
  }
  lobby();
}
