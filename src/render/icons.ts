import { TROPHY_GRADES } from '@/data/trophies';

export const shapes: Record<string, string>={
  star:'<path fill="currentColor" stroke="none" d="M12 1.2c.8 5.4 4.3 9.1 10.8 10.8-6.5 1.7-10 5.4-10.8 10.8-.8-5.4-4.3-9.1-10.8-10.8C7.7 10.3 11.2 6.6 12 1.2Z"/>',
  arrow:'<path d="M5 12h14m-5.5-5.5L19 12l-5.5 5.5"/>',
  back:'<path d="M19 12H5m5.5 5.5L5 12l5.5-5.5"/>',
  close:'<path d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9.3 9.2a2.8 2.8 0 0 1 5.5.7c0 1.9-2.8 2.2-2.8 4.1m0 2.9h.01"/>',
  book:'<rect x="4.5" y="3.5" width="15" height="17" rx="3"/><path d="M8.5 3.5v17m3-12.5h4.5m-4.5 3.5h3.5"/>',
  heart:'<path d="M20.5 8.7c0 4.3-8.5 9.8-8.5 9.8s-8.5-5.5-8.5-9.8A4.3 4.3 0 0 1 12 7.1a4.3 4.3 0 0 1 8.5 1.6Z"/>',
  sound:'<path d="M4 9.5v5h3.5l4.5 3.8V5.7L7.5 9.5H4Zm11.5 0a4 4 0 0 1 0 5m2.7-7.3a7.5 7.5 0 0 1 0 9.6"/>',
  mute:'<path d="M4 9.5v5h3.5l4.5 3.8V5.7L7.5 9.5H4Zm12 .5 4 4m0-4-4 4"/>',
  music:'<path d="M9.5 17.5V5.4l10-2v12"/><circle cx="6.8" cy="17.8" r="2.7"/><circle cx="16.8" cy="15.8" r="2.7"/>',
  musicOff:'<path d="M9.5 9.4V5.4l10-2v9.4M9.5 17.8v-4.2M3.6 3.6l16.8 16.8"/><circle cx="6.8" cy="17.8" r="2.7"/><path d="M19.2 14.6a2.7 2.7 0 0 0-3.4-1.3"/>',
  shield:'<path d="M12 3 4 6v6c0 4.5 4 7.5 8 9 4-1.5 8-4.5 8-9V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  file:'<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',
  mail:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m3 7 9 6 9-6"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 10.3v5.2m0-8.1h.01"/>',
  clock:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v4.8l3.2 2"/>',
  cards:'<rect x="4" y="6" width="11" height="14" rx="2.5" transform="rotate(-7 9.5 13)"/><rect x="9" y="4" width="11" height="14" rx="2.5" transform="rotate(6 14.5 11)"/>',
  sparkle:'<path fill="currentColor" stroke="none" d="M12 2.2c.9 4.5 3.3 6.9 7.8 7.8-4.5.9-6.9 3.3-7.8 7.8-.9-4.5-3.3-6.9-7.8-7.8 4.5-.9 6.9-3.3 7.8-7.8ZM18.5 15.2c.4 1.6 1.3 2.5 2.9 2.9-1.6.4-2.5 1.3-2.9 2.9-.4-1.6-1.3-2.5-2.9-2.9 1.6-.4 2.5-1.3 2.9-2.9Z"/>',
  emptyPack:'<rect x="5" y="3.5" width="14" height="17" rx="3" fill="#fff3cf"/><path d="M5 7.5h14M5 16.5h14"/><circle cx="12" cy="12" r="2.6" fill="#ffd25a"/>',
  emptyHeart:'<path fill="#ffd5e0" d="M20.5 8.7c0 4.3-8.5 9.8-8.5 9.8s-8.5-5.5-8.5-9.8A4.3 4.3 0 0 1 12 7.1a4.3 4.3 0 0 1 8.5 1.6Z"/><path d="M9.5 10.5c.6-.7 1.4-.9 2-.6" stroke="#fff"/>',
  settings:'<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 .9-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5.9H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  bolt:'<path fill="currentColor" stroke="currentColor" stroke-width="1.2" d="M13.2 2.4 5.4 13h5.4l-1.2 8.6L18.6 11h-5.4l0-8.6Z"/>',
  grid:'<rect x="3.5" y="4" width="7" height="7" rx="2"/><rect x="13.5" y="4" width="7" height="7" rx="2"/><rect x="3.5" y="13" width="7" height="7" rx="2"/><rect x="13.5" y="13" width="7" height="7" rx="2"/>',
  stack:'<rect x="6" y="3.5" width="12" height="15" rx="2.5"/><path d="M4.5 7.5v11A2.5 2.5 0 0 0 7 21h9"/>',
  user:'<circle cx="12" cy="8.2" r="3.8"/><path d="M4.8 19.6a7.2 7.2 0 0 1 14.4 0"/>',
  crown:'<path d="M3.5 17.5h17l1.2-9.2-5.1 3.6L12 5.5l-4.6 6.4-5.1-3.6z"/><path d="M4.5 20h15"/>',
  refresh:'<path d="M20 11a8 8 0 1 0 2 5.3M20 4v7h-7"/>',
  logout:'<path d="M10 4.5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h4"/><path d="M14.5 16.5 19.5 12l-5-4.5M19.5 12H9.5"/>',
  gift:'<rect x="3.5" y="10.5" width="17" height="10" rx="2"/><path d="M2.5 7.5h19v3h-19zM12 7.5v13"/><path d="M12 7.5H8.5a2 2 0 1 1 0-4c2.4 0 3.5 4 3.5 4Zm0 0h3.5a2 2 0 1 0 0-4c-2.4 0-3.5 4-3.5 4Z"/>',
  search:'<circle cx="11" cy="11" r="6.8"/><path d="m16.2 16.2 4.3 4.3"/>',
  send:'<path d="M21 3 10 14"/><path d="m21 3-6.5 18-4.5-7-7-4.5Z"/>',
  lock:'<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8.2 11V7.8a3.8 3.8 0 0 1 7.6 0V11"/>',
  check:'<path d="m5 12.5 4.5 4.5L19 7.5"/>',
};
export const icon=name=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes[name]}</svg>`;


export const ENTRY_ICONS: Record<string, string>={
  home:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none"><g transform="rotate(-7 11 12.6)"><rect x="4.8" y="4" width="12.4" height="16.8" rx="2.3" fill="#fff3cf"/><path d="M4.8 6.3A2.3 2.3 0 0 1 7.1 4h7.8a2.3 2.3 0 0 1 2.3 2.3v1.3H4.8Z" fill="#ffd44d"/><path d="M4.8 17.4h12.4v1.1a2.3 2.3 0 0 1-2.3 2.3H7.1a2.3 2.3 0 0 1-2.3-2.3Z" fill="#ffd44d"/><rect x="4.8" y="4" width="12.4" height="16.8" rx="2.3" stroke="#2d1e42" stroke-width="1.7"/><path d="M4.8 7.6h12.4M4.8 17.4h12.4" stroke="#2d1e42" stroke-width="1.5"/><circle cx="11" cy="12.5" r="3.2" fill="#4fb4ff" stroke="#2d1e42" stroke-width="1.5"/><path d="M9.6 11.1a2 2 0 0 1 1.7-.5" stroke="#ffffffcc" stroke-width="1.1" stroke-linecap="round"/></g><path d="M18.4 3.1c.5 2.4 1.5 3.4 3.9 3.9-2.4.5-3.4 1.5-3.9 3.9-.5-2.4-1.5-3.4-3.9-3.9 2.4-.5 3.4-1.5 3.9-3.9Z" fill="#ffe162" stroke="#2d1e42" stroke-width="1.35" stroke-linejoin="round"/><circle cx="20.4" cy="12.6" r="1.25" fill="#ff7383"/></svg>`,
  binder:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none"><rect x="3" y="6.2" width="11.2" height="14.4" rx="2.6" transform="rotate(-9 8.6 13.4)" fill="#c7a8ff" stroke="#2d1e42" stroke-width="1.7"/><rect x="9.2" y="3.8" width="11.4" height="14.8" rx="2.6" transform="rotate(7 14.9 11.2)" fill="#62beff" stroke="#2d1e42" stroke-width="1.7"/><path d="M15.1 7.6l1.1 2.2 2.4.4-1.8 1.7.4 2.4-2.1-1.1-2.1 1.1.4-2.4-1.8-1.7 2.4-.4z" fill="#ffe162" stroke="#2d1e42" stroke-width="1.2" stroke-linejoin="round"/><circle cx="12.2" cy="6.6" r=".8" fill="#ffffffcc"/></svg>`,
  market:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none"><rect x="4.6" y="10.2" width="14.8" height="10.4" rx="2.2" fill="#fff3cf" stroke="#2d1e42" stroke-width="1.7"/><rect x="9.8" y="14" width="4.4" height="6.6" rx="1.2" fill="#6cc7ff" stroke="#2d1e42" stroke-width="1.5"/><path d="M3.4 9.2 5.2 4.2h13.6l1.8 5" fill="#ff7383" stroke="#2d1e42" stroke-width="1.7" stroke-linejoin="round"/><path d="M9.3 4.2 8.7 9.2M14.7 4.2l.6 5" stroke="#fff6df" stroke-width="2.1"/><path d="M3.4 9.2a2.87 2.87 0 0 0 5.73 0 2.87 2.87 0 0 0 5.74 0 2.87 2.87 0 0 0 5.73 0" fill="#ff7383" stroke="#2d1e42" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  trophy:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none"><path d="M7.4 5.8H4.5c0 3 1.2 4.8 3.5 5.2M16.6 5.8h2.9c0 3-1.2 4.8-3.5 5.2" stroke="#2d1e42" stroke-width="2" stroke-linecap="round"/><path d="M7.4 5.8H4.7c0 2.7 1.1 4.3 3.2 4.7M16.6 5.8h2.7c0 2.7-1.1 4.3-3.2 4.7" stroke="#f7b731" stroke-width="1.2" stroke-linecap="round"/><path d="M7.2 4.2h9.6v5.2a4.8 4.8 0 0 1-9.6 0V4.2Z" fill="#ffd954" stroke="#2d1e42" stroke-width="1.7" stroke-linejoin="round"/><path d="M12 14.2v3.1" stroke="#2d1e42" stroke-width="2.2" stroke-linecap="round"/><rect x="8.2" y="17.2" width="7.6" height="3.2" rx="1.2" fill="#f5a623" stroke="#2d1e42" stroke-width="1.6"/><path d="M9.6 6.4v2.6" stroke="#ffffffcc" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  gift:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none"><rect x="4" y="10.2" width="16" height="10.6" rx="2.4" fill="#ff758a" stroke="#2d1e42" stroke-width="1.6"/><rect x="2.6" y="7.4" width="18.8" height="4.4" rx="1.6" fill="#ff96a6" stroke="#2d1e42" stroke-width="1.6"/><path d="M10.2 7.4h3.6v13.4h-3.6z" fill="#ffe066" stroke="#2d1e42" stroke-width="1.4"/><path d="M12 7.4C8.2 7.4 5.6 5.8 7 4c1.4-1.8 3.9 1 5 3.4Zm0 0c3.8 0 6.4-1.6 5-3.4-1.4-1.8-3.9 1-5 3.4Z" fill="#ffe066" stroke="#2d1e42" stroke-width="1.5" stroke-linejoin="round"/><path d="M5.4 9.2h3.4" stroke="#ffffffb8" stroke-width="1.3" stroke-linecap="round"/></svg>`,
  workshop:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none"><rect x="4.4" y="4.2" width="13.2" height="15.8" rx="2.6" fill="#fff3cf" stroke="#2d1e42" stroke-width="1.7"/><path d="M4.4 7.4h13.2M7.6 11h6.8M7.6 14.4h4.8" stroke="#2d1e42" stroke-width="1.6" stroke-linecap="round"/><path d="M17.2 10.6c.7 3 2.1 4.4 5.1 5.1-3 .7-4.4 2.1-5.1 5.1-.7-3-2.1-4.4-5.1-5.1 3-.7 4.4-2.1 5.1-5.1Z" fill="#ffd954" stroke="#2d1e42" stroke-width="1.4" stroke-linejoin="round"/><circle cx="7.4" cy="5.8" r=".8" fill="#a87cff"/><circle cx="10.2" cy="5.8" r=".8" fill="#ff7383"/></svg>`,
  leaderboard:`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none"><rect x="3.2" y="12.4" width="5.2" height="7.8" rx="1.4" fill="#c7e2ff" stroke="#2d1e42" stroke-width="1.6"/><rect x="9.4" y="8.4" width="5.2" height="11.8" rx="1.4" fill="#ffd954" stroke="#2d1e42" stroke-width="1.6"/><rect x="15.6" y="14.2" width="5.2" height="6" rx="1.4" fill="#f7c8a0" stroke="#2d1e42" stroke-width="1.6"/><path d="M9.4 6.5 10.6 3.5l1.4 1.6 1.4-1.6 1.2 3z" fill="#ffb732" stroke="#2d1e42" stroke-width="1.35" stroke-linejoin="round"/></svg>`,
};

export const LANG_ICON='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><ellipse cx="12" cy="12" rx="4.2" ry="9" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3.6 9.2h16.8M3.6 14.8h16.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

let cupSeq=0;
export const cupIcon=level=>{
  const g=Math.min(Math.max(level,0),TROPHY_GRADES.length-1),rainbow=g===4,id='cupg'+(++cupSeq),[a,b]=TROPHY_GRADES[g],fill=rainbow?`url(#${id})`:a,line=rainbow?'#8a63d2':b;
  // rainbow cups use the UR look: the holo colours slide across, with a sweep of light
  const defs=rainbow?`<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0" spreadMethod="repeat">${['#ff3d7f','#ff9f0a','#f5c400','#18c98f','#2f9bff','#a855f7','#ff3d7f'].map((c,i)=>`<stop offset="${(i/6).toFixed(3)}" stop-color="${c}"/>`).join('')}<animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="-1 0" dur="2.6s" repeatCount="indefinite"/></linearGradient><linearGradient id="${id}s" x1="0" y1="0" x2="1" y2="0"><stop offset=".3" stop-color="#fff" stop-opacity="0"/><stop offset=".46" stop-color="#fff" stop-opacity=".72"/><stop offset=".52" stop-color="#fff" stop-opacity=".25"/><stop offset=".66" stop-color="#fff" stop-opacity="0"/><animateTransform attributeName="gradientTransform" type="translate" values="-1 0;1.2 0;1.2 0" keyTimes="0;.6;1" dur="2.6s" repeatCount="indefinite"/></linearGradient></defs>`:'';
  const bowl='M9 5h14v7a7 7 0 0 1-14 0z',base='M11.200 23h9.600a1.200 1.200 0 0 1 1.200 1.200v1.200a1.200 1.200 0 0 1-1.200 1.200h-9.600a1.200 1.200 0 0 1-1.200-1.200v-1.200a1.200 1.200 0 0 1 1.200-1.200z';
  const shine=rainbow?`<path d="${bowl}" fill="url(#${id}s)"/><path d="${base}" fill="url(#${id}s)"/>`:'';
  return `<svg class="cup${rainbow?' rainbow':''}" viewBox="0 0 32 32" aria-hidden="true">${defs}<path d="M9 7H5.500c0 4 1.600 6.400 4.600 6.900M23 7h3.500c0 4-1.600 6.400-4.600 6.900" fill="none" stroke="${line}" stroke-width="2" stroke-linecap="round"/><path d="${bowl}" fill="${fill}" stroke="${line}" stroke-width="1"/><path d="M14.200 18.500h3.600l.7 4.500h-5z" fill="${line}"/><path d="${base}" fill="${fill}" stroke="${line}" stroke-width="1"/>${shine}<path d="M12 7.500v4.500a4 4 0 0 0 1.600 3.200" fill="none" stroke="#ffffffc0" stroke-width="1.400" stroke-linecap="round"/></svg>`;
};

let logoSeq = 0;

export function brandLogoSvg(): string {
  const p = 'bl' + ++logoSeq;
  return `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true"><defs><linearGradient id="${p}Bg" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#533da8"/><stop offset="55%" stop-color="#2e1f63"/><stop offset="100%" stop-color="#1b123d"/></linearGradient><linearGradient id="${p}Card" x1="16" y1="10" x2="48" y2="54" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#fff9d6"/><stop offset="52%" stop-color="#ffd559"/><stop offset="100%" stop-color="#ee9d22"/></linearGradient><linearGradient id="${p}Earth" x1="22" y1="21" x2="42" y2="43" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#74e4ff"/><stop offset="55%" stop-color="#2d8ff0"/><stop offset="100%" stop-color="#1d55b8"/></linearGradient><linearGradient id="${p}Star" x1="42" y1="7" x2="55" y2="25" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#ffffff"/><stop offset="48%" stop-color="#fff099"/><stop offset="100%" stop-color="#ffb01f"/></linearGradient><linearGradient id="${p}Orbit" x1="14" y1="41" x2="50" y2="23" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#ffe78a"/><stop offset="50%" stop-color="#ffffff"/><stop offset="100%" stop-color="#ffbe3b"/></linearGradient></defs><rect x="3" y="3" width="58" height="58" rx="17" fill="url(#${p}Bg)" stroke="#1d1338" stroke-width="3"/><path d="M14 9.5h36" stroke="#ffffff30" stroke-width="2.2" stroke-linecap="round"/><circle cx="13" cy="17" r="1.5" fill="#ffd978" opacity=".85"/><circle cx="51" cy="46" r="1.4" fill="#9ae6ff" opacity=".8"/><circle cx="15" cy="49" r="1.1" fill="#ffffff" opacity=".6"/><g class="bl-card-group" transform="rotate(-7 31 33)"><rect x="17.5" y="13.5" width="29" height="40" rx="6.5" fill="#130b2b" opacity=".55"/><rect x="16" y="11" width="29" height="40" rx="6.5" fill="url(#${p}Card)" stroke="#23163b" stroke-width="2.5"/><rect x="20" y="15.5" width="21" height="24" rx="3.5" fill="#23194a" stroke="#23163b" stroke-width="1.6"/><circle cx="30.5" cy="27.5" r="8.2" fill="url(#${p}Earth)" stroke="#1f1436" stroke-width="1.6"/><path d="M25.5 23.6c1.8-.9 3.9-.3 4.6 1.1.6 1.2-.7 2.2-.3 3.4.4 1.1 1.7 1.4 1.3 2.7-.4 1.2-2.2 1.8-3.6 1.1-1.7-.9-2.8-2.9-2.7-5 .1-1.3.2-2.8.7-3.3Z" fill="#7ce5a2"/><path d="M33.2 22.8c1.6.3 3.2 1.7 3.7 3.4.3 1.1-.4 2.4-1.4 2.8-1 .4-1.8-.4-2.3-1.3-.5-.9-1.1-1.5-1.1-2.6 0-1.1.3-2.4 1.1-2.3Z" fill="#ffe074"/><path d="M26.6 22.4a6.2 6.2 0 0 1 4.2-1.2" stroke="#ffffffb8" stroke-width="1.4" stroke-linecap="round"/><path d="M22.5 43.8h10.5" stroke="#23163b" stroke-width="2.2" stroke-linecap="round"/><path d="M22.5 47.4h6.5" stroke="#8f5414" stroke-width="1.8" stroke-linecap="round"/><circle cx="37.8" cy="45.6" r="2.1" fill="#fff7cc" stroke="#23163b" stroke-width="1.4"/></g><path d="M12.5 39.5c4.2 5.4 18.2 3.2 29.8-3.5 9.2-5.3 13.8-12.5 11.2-16.5" stroke="url(#${p}Orbit)" stroke-width="2.3" stroke-linecap="round" opacity=".92"/><path class="bl-star" d="M48 7.5c1.1 5.4 3.4 7.7 8.8 8.8-5.4 1.1-7.7 3.4-8.8 8.8-1.1-5.4-3.4-7.7-8.8-8.8 5.4-1.1 7.7-3.4 8.8-8.8Z" fill="url(#${p}Star)" stroke="#23163b" stroke-width="2.1" stroke-linejoin="round"/><circle cx="48" cy="16.3" r="1.7" fill="#ffffff"/></svg>`;
}

export function mountStaticIcons(): void {
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach(el => {
    const key = el.dataset.icon;
    if (key) el.innerHTML = icon(key);
  });
  document.querySelectorAll<HTMLElement>('[data-entry]').forEach(el => {
    const key = el.dataset.entry;
    if (key && ENTRY_ICONS[key]) el.innerHTML = ENTRY_ICONS[key];
  });
  document.querySelectorAll<HTMLElement>('[data-brand-logo]').forEach(el => {
    el.innerHTML = brandLogoSvg();
  });
}
