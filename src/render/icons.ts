import { TROPHY_GRADES } from '@/data/trophies';

export const shapes: Record<string, string>={
  star:'<path fill="currentColor" stroke="none" d="M12 1c.7 5.6 4.4 9.3 11 11-6.6 1.7-10.3 5.4-11 11-.7-5.6-4.4-9.3-11-11C7.6 10.3 11.300 6.600 12 1Z"/>',
  arrow:'<path d="M4 12h15m-5.500-5.500L19 12l-5.500 5.500"/>',
  back:'<path d="M20 12H5m5.500 5.500L5 12l5.500-5.500"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9.300 9.200a2.800 2.800 0 0 1 5.500.700c0 1.900-2.800 2.200-2.800 4.100m0 2.900h.010"/>',
  book:'<rect x="4.500" y="3.500" width="15" height="17" rx="2"/><path d="M8.500 3.500v17m3-12.500h4.500m-4.500 3.500h3.500"/>',
  heart:'<path d="M20.500 8.700c0 4.300-8.500 9.800-8.500 9.800s-8.500-5.500-8.500-9.800A4.300 4.300 0 0 1 12 7.100a4.300 4.300 0 0 1 8.500 1.600Z"/>',
  sound:'<path d="M4 9.500v5h3.500l4.500 3.800V5.700L7.500 9.500H4Zm11.500 0a4 4 0 0 1 0 5m2.700-7.300a7.500 7.500 0 0 1 0 9.600"/>',
  mute:'<path d="M4 9.500v5h3.500l4.500 3.800V5.700L7.500 9.500H4Zm12 .500 4 4m0-4-4 4"/>',
  shield:'<path d="M12 3 4 6v6c0 4.5 4 7.5 8 9 4-1.5 8-4.5 8-9V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  file:'<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',
  mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 10.300v5.200m0-8.100h.010"/>',
};
export const icon=name=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes[name]}</svg>`;


export const ENTRY_ICONS: Record<string, string>={
  home:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="m3 10 9-7 9 7M5.5 9v11h13V9M9.5 20v-6h5v6"/></svg>`,
  binder:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="6.5" width="11" height="14" rx="1.8" transform="rotate(-8 9 13.5)"/><rect x="9.5" y="4" width="11" height="14" rx="1.8" transform="rotate(8 15 11)" fill="#1c1630"/><path d="M15.2 8.2l.9 1.9 2 .3-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.3z" stroke-width="1.1"/></svg>`,
  market:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5l1.6-5h12.8l1.6 5"/><path d="M4 9.5a2.67 2.67 0 0 0 5.33 0 2.67 2.67 0 0 0 5.34 0 2.67 2.67 0 0 0 5.33 0"/><path d="M5.5 12.5V20h13v-7.5"/><path d="M10 20v-4.5h4V20"/></svg>`,
  trophy:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 4h9v5a4.500 4.500 0 0 1-9 0z"/><path d="M7.500 5.500H4.500c0 3 1.200 4.600 3.400 5M16.500 5.500h3c0 3-1.200 4.600-3.400 5"/><path d="M12 13.500V17"/><path d="M8.500 20h7M9.500 17h5v3h-5z"/></svg>`,
  gift:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none"><rect x="4" y="10" width="16" height="11" rx="2" fill="#dd737d" stroke="#a34658" stroke-width=".8"/><rect x="2.5" y="7.5" width="19" height="4.5" rx="1.3" fill="#ee9b91" stroke="#a34658" stroke-width=".8"/><path d="M10 7.5h4V21h-4z" fill="#f6d57f"/><path d="M12 7.5C8 7.5 5.3 5.9 6.8 3.9 8.3 1.9 11 5 12 7.5Zm0 0c4 0 6.7-1.6 5.2-3.6C15.7 1.9 13 5 12 7.5Z" stroke="#c79538" stroke-width="1.6" stroke-linejoin="round"/><path d="M5.3 9h13.4" stroke="#fff" stroke-opacity=".35" stroke-linecap="round"/></svg>`,
};

export const LANG_ICON='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="3.5" width="12" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.6 12.6 8.5 6.3l2.9 6.3M6.6 10.5h3.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><rect x="9.5" y="8.5" width="12" height="12" rx="3" fill="#fffdf8" stroke="currentColor" stroke-width="1.5"/><text x="15.5" y="18.3" text-anchor="middle" font-size="8.6" font-weight="700" fill="currentColor" font-family="system-ui,sans-serif">文</text></svg>';

let cupSeq=0;
export const cupIcon=level=>{
  const g=Math.min(Math.max(level,0),TROPHY_GRADES.length-1),rainbow=g===4,id='cupg'+(++cupSeq),[a,b]=TROPHY_GRADES[g],fill=rainbow?`url(#${id})`:a,line=rainbow?'#8a63d2':b;
  // rainbow cups use the UR look: the holo colours slide across, with a sweep of light
  const defs=rainbow?`<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0" spreadMethod="repeat">${['#ff3d7f','#ff9f0a','#f5c400','#18c98f','#2f9bff','#a855f7','#ff3d7f'].map((c,i)=>`<stop offset="${(i/6).toFixed(3)}" stop-color="${c}"/>`).join('')}<animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="-1 0" dur="2.6s" repeatCount="indefinite"/></linearGradient><linearGradient id="${id}s" x1="0" y1="0" x2="1" y2="0"><stop offset=".3" stop-color="#fff" stop-opacity="0"/><stop offset=".46" stop-color="#fff" stop-opacity=".72"/><stop offset=".52" stop-color="#fff" stop-opacity=".25"/><stop offset=".66" stop-color="#fff" stop-opacity="0"/><animateTransform attributeName="gradientTransform" type="translate" values="-1 0;1.2 0;1.2 0" keyTimes="0;.6;1" dur="2.6s" repeatCount="indefinite"/></linearGradient></defs>`:'';
  const bowl='M9 5h14v7a7 7 0 0 1-14 0z',base='M11.200 23h9.600a1.200 1.200 0 0 1 1.200 1.200v1.200a1.200 1.200 0 0 1-1.200 1.200h-9.600a1.200 1.200 0 0 1-1.200-1.200v-1.200a1.200 1.200 0 0 1 1.200-1.200z';
  const shine=rainbow?`<path d="${bowl}" fill="url(#${id}s)"/><path d="${base}" fill="url(#${id}s)"/>`:'';
  return `<svg class="cup${rainbow?' rainbow':''}" viewBox="0 0 32 32" aria-hidden="true">${defs}<path d="M9 7H5.500c0 4 1.600 6.400 4.600 6.900M23 7h3.500c0 4-1.600 6.400-4.600 6.900" fill="none" stroke="${line}" stroke-width="2" stroke-linecap="round"/><path d="${bowl}" fill="${fill}" stroke="${line}" stroke-width="1"/><path d="M14.200 18.500h3.600l.7 4.500h-5z" fill="${line}"/><path d="${base}" fill="${fill}" stroke="${line}" stroke-width="1"/>${shine}<path d="M12 7.500v4.500a4 4 0 0 0 1.600 3.200" fill="none" stroke="#ffffffc0" stroke-width="1.400" stroke-linecap="round"/></svg>`;
};

export function mountStaticIcons(): void {
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach(el => {
    const key = el.dataset.icon;
    if (key) el.innerHTML = icon(key);
  });
  document.querySelectorAll<HTMLElement>('[data-entry]').forEach(el => {
    const key = el.dataset.entry;
    if (key && ENTRY_ICONS[key]) el.innerHTML = ENTRY_ICONS[key];
  });
}
