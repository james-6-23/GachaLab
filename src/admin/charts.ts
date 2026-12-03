import type { DailyTrafficPoint, HourlyTrafficPoint } from './api';

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => {
    if (ch === '&') return '&amp;';
    if (ch === '<') return '&lt;';
    if (ch === '>') return '&gt;';
    if (ch === '"') return '&quot;';
    return '&#39;';
  });
}

function niceMax(rawMax: number): number {
  if (rawMax <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(rawMax));
  const scaled = rawMax / pow;
  const step = scaled <= 1.2 ? 1.2 : scaled <= 2 ? 2 : scaled <= 3 ? 3 : scaled <= 5 ? 5 : 10;
  return Math.ceil(step * pow);
}

function formatHourLocal(hourKey: string): string {
  const d = new Date(`${hourKey}:00:00Z`);
  if (Number.isNaN(d.getTime())) return hourKey.slice(11, 13) + ':00';
  return `${String(d.getHours()).padStart(2, '0')}:00`;
}

function formatHourFullLocal(hourKey: string): string {
  const d = new Date(`${hourKey}:00:00Z`);
  if (Number.isNaN(d.getTime())) return hourKey;
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:00`;
}

function buildSmoothPath(coords: Array<[number, number]>): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
  let d = `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const [x0, y0] = coords[i];
    const [x1, y1] = coords[i + 1];
    const cx = (x0 + x1) / 2;
    d += ` C ${cx.toFixed(1)} ${y0.toFixed(1)}, ${cx.toFixed(1)} ${y1.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  }
  return d;
}

export function renderTraffic24hChart(points: HourlyTrafficPoint[]): string {
  if (!points.length) {
    return `<div class="adm-chart-empty">暂无 24 小时流量数据</div>`;
  }

  const W = 760;
  const H = 248;
  const padL = 44;
  const padR = 18;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const baseY = padT + plotH;

  const rawMax = Math.max(1, ...points.map((p) => Math.max(p.api, p.pv, p.errors)));
  const yMax = niceMax(rawMax);
  const stepX = points.length > 1 ? plotW / (points.length - 1) : plotW;

  const xOf = (i: number) => padL + i * stepX;
  const yOf = (v: number) => baseY - (Math.max(0, v) / yMax) * plotH;

  const apiCoords: Array<[number, number]> = points.map((p, i) => [xOf(i), yOf(p.api)]);
  const pvCoords: Array<[number, number]> = points.map((p, i) => [xOf(i), yOf(p.pv)]);

  const apiLine = buildSmoothPath(apiCoords);
  const apiArea = `${apiLine} L ${apiCoords[apiCoords.length - 1][0].toFixed(1)} ${baseY} L ${apiCoords[0][0].toFixed(1)} ${baseY} Z`;
  const pvLine = buildSmoothPath(pvCoords);

  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((ratio) => {
      const val = Math.round(yMax * ratio);
      const y = yOf(val);
      return `<g>
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" class="adm-chart-grid${ratio === 0 ? ' is-base' : ''}"/>
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="adm-chart-axis">${val}</text>
      </g>`;
    })
    .join('');

  const xLabels = points
    .map((p, i) => {
      if (i % 4 !== 0 && i !== points.length - 1) return '';
      return `<text x="${xOf(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" class="adm-chart-axis">${esc(formatHourLocal(p.hourKey))}</text>`;
    })
    .join('');

  const errorBars = points
    .map((p, i) => {
      if (p.errors <= 0) return '';
      const h = Math.max(3, (p.errors / yMax) * plotH);
      return `<rect x="${(xOf(i) - 4).toFixed(1)}" y="${(baseY - h).toFixed(1)}" width="8" height="${h.toFixed(1)}" rx="2" class="adm-chart-err-bar"/>`;
    })
    .join('');

  const dotsAndTargets = points
    .map((p, i) => {
      const x = xOf(i);
      const hitX = Math.max(padL, x - stepX / 2);
      const hitW = Math.min(W - padR - hitX, i === 0 || i === points.length - 1 ? stepX / 2 : stepX);
      const tip = JSON.stringify({
        title: formatHourFullLocal(p.hourKey),
        rows: [
          { label: 'API 请求', value: `${p.api.toLocaleString()} 次`, color: '#5c46d6' },
          { label: '页面访问 PV', value: `${p.pv.toLocaleString()} 次`, color: '#e59a10' },
          { label: '异常请求', value: `${p.errors.toLocaleString()} 次`, color: '#d9304f' },
          { label: 'API 均耗', value: `${p.avgLatencyMs} ms`, color: '#0f766e' },
        ],
      });
      return `<g class="adm-chart-col" data-chart-tip="${esc(tip)}" data-cx="${x.toFixed(1)}">
        <line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${baseY}" class="adm-chart-guide"/>
        <circle cx="${x.toFixed(1)}" cy="${yOf(p.api).toFixed(1)}" r="3.5" class="adm-chart-dot adm-chart-dot--api"/>
        <circle cx="${x.toFixed(1)}" cy="${yOf(p.pv).toFixed(1)}" r="3.2" class="adm-chart-dot adm-chart-dot--pv"/>
        <rect x="${hitX.toFixed(1)}" y="${padT}" width="${Math.max(10, hitW).toFixed(1)}" height="${plotH}" fill="transparent" class="adm-chart-hit"/>
      </g>`;
    })
    .join('');

  return `<div class="adm-chart-stage" data-chart-stage>
    <svg viewBox="0 0 ${W} ${H}" class="adm-chart-svg" role="img" aria-label="24小时流量趋势图">
      <defs>
        <linearGradient id="admApiGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#6b4ce6" stop-opacity="0.30"/>
          <stop offset="100%" stop-color="#6b4ce6" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      ${gridLines}
      ${errorBars}
      <path d="${apiArea}" fill="url(#admApiGrad)"/>
      <path d="${apiLine}" fill="none" stroke="#5c46d6" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="${pvLine}" fill="none" stroke="#e59a10" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      ${xLabels}
      ${dotsAndTargets}
    </svg>
    <div class="adm-chart-tooltip" data-chart-tooltip hidden></div>
  </div>`;
}

export function renderTraffic7dChart(points: DailyTrafficPoint[]): string {
  if (!points.length) {
    return `<div class="adm-chart-empty">暂无近 7 天流量数据</div>`;
  }

  const W = 760;
  const H = 248;
  const padL = 44;
  const padR = 18;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const baseY = padT + plotH;

  const rawMax = Math.max(1, ...points.map((p) => Math.max(p.api, p.pv, p.uv)));
  const yMax = niceMax(rawMax);
  const slotW = plotW / points.length;

  const yOf = (v: number) => baseY - (Math.max(0, v) / yMax) * plotH;

  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((ratio) => {
      const val = Math.round(yMax * ratio);
      const y = yOf(val);
      return `<g>
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" class="adm-chart-grid${ratio === 0 ? ' is-base' : ''}"/>
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="adm-chart-axis">${val}</text>
      </g>`;
    })
    .join('');

  const uvCoords: Array<[number, number]> = points.map((p, i) => [padL + slotW * i + slotW / 2, yOf(p.uv)]);
  const uvLine = buildSmoothPath(uvCoords);

  const groups = points
    .map((p, i) => {
      const cx = padL + slotW * i + slotW / 2;
      const barW = Math.min(24, slotW * 0.24);
      const apiH = p.api > 0 ? Math.max(3, (p.api / yMax) * plotH) : 0;
      const pvH = p.pv > 0 ? Math.max(3, (p.pv / yMax) * plotH) : 0;

      const tip = JSON.stringify({
        title: `${p.dayKey} (${p.label})`,
        rows: [
          { label: 'API 请求', value: `${p.api.toLocaleString()} 次`, color: '#5c46d6' },
          { label: '页面 PV', value: `${p.pv.toLocaleString()} 次`, color: '#e59a10' },
          { label: '独立访客 UV', value: `${p.uv.toLocaleString()} 人`, color: '#16a34a' },
          { label: '新增注册 / 峰值在线', value: `+${p.newUsers} / ${p.peakOnline} 人`, color: '#0284c7' },
        ],
      });

      return `<g class="adm-chart-col" data-chart-tip="${esc(tip)}" data-cx="${cx.toFixed(1)}">
        <rect x="${(cx - barW - 3).toFixed(1)}" y="${(baseY - apiH).toFixed(1)}" width="${barW.toFixed(1)}" height="${apiH.toFixed(1)}" rx="5" class="adm-chart-bar adm-chart-bar--api"/>
        <rect x="${(cx + 3).toFixed(1)}" y="${(baseY - pvH).toFixed(1)}" width="${barW.toFixed(1)}" height="${pvH.toFixed(1)}" rx="5" class="adm-chart-bar adm-chart-bar--pv"/>
        <circle cx="${cx.toFixed(1)}" cy="${yOf(p.uv).toFixed(1)}" r="4" class="adm-chart-dot adm-chart-dot--uv"/>
        <text x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle" class="adm-chart-axis">${esc(p.label)}</text>
        <rect x="${(padL + slotW * i).toFixed(1)}" y="${padT}" width="${slotW.toFixed(1)}" height="${plotH}" fill="transparent" class="adm-chart-hit"/>
      </g>`;
    })
    .join('');

  return `<div class="adm-chart-stage" data-chart-stage>
    <svg viewBox="0 0 ${W} ${H}" class="adm-chart-svg" role="img" aria-label="近7天流量与访客趋势图">
      ${gridLines}
      ${groups}
      <path d="${uvLine}" fill="none" stroke="#16a34a" stroke-width="2.4" stroke-dasharray="5 3" stroke-linecap="round"/>
    </svg>
    <div class="adm-chart-tooltip" data-chart-tooltip hidden></div>
  </div>`;
}

export function bindChartTooltips(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-chart-stage]').forEach((stage) => {
    const tooltip = stage.querySelector<HTMLElement>('[data-chart-tooltip]');
    if (!tooltip) return;

    const showTip = (col: Element, clientX: number, clientY: number) => {
      const raw = col.getAttribute('data-chart-tip');
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as {
          title: string;
          rows: Array<{ label: string; value: string; color: string }>;
        };
        tooltip.innerHTML = `<div class="adm-tip-title">${esc(parsed.title)}</div>
          ${parsed.rows
            .map(
              (r) => `<div class="adm-tip-row">
                <span><i style="background:${esc(r.color)}"></i>${esc(r.label)}</span>
                <b>${esc(r.value)}</b>
              </div>`,
            )
            .join('')}`;
        tooltip.hidden = false;

        const rect = stage.getBoundingClientRect();
        const tipW = tooltip.offsetWidth || 180;
        const tipH = tooltip.offsetHeight || 100;
        let left = clientX - rect.left + 14;
        if (left + tipW > rect.width - 8) {
          left = Math.max(8, clientX - rect.left - tipW - 14);
        }
        const top = Math.max(8, Math.min(rect.height - tipH - 8, clientY - rect.top - tipH / 2));
        tooltip.style.left = `${left}px`;
        tooltip.style.top = `${top}px`;
      } catch {}
    };

    stage.querySelectorAll('.adm-chart-col').forEach((col) => {
      col.addEventListener('pointerenter', (e) => {
        const ev = e as PointerEvent;
        col.classList.add('is-hover');
        showTip(col, ev.clientX, ev.clientY);
      });
      col.addEventListener('pointermove', (e) => {
        const ev = e as PointerEvent;
        showTip(col, ev.clientX, ev.clientY);
      });
      col.addEventListener('pointerleave', () => {
        col.classList.remove('is-hover');
        tooltip.hidden = true;
      });
    });

    stage.addEventListener('pointerleave', () => {
      tooltip.hidden = true;
    });
  });
}
