import { GIFT_DAILY_LIMIT } from '@/data/packs';
import { applyWish } from '@/data/wishes';
import { identityOf, loadPerson, personKey } from '@/core/person';
import { giftSeal } from '@/core/giftSeal';
import { giftQuota, giftToday, isGifted, isNamesakeCard, loadCollectedPerson, save, storeSave } from '@/core/store';
import { sfx } from '@/render/audio';
import { giftPicture, readGiftPicture } from '@/render/giftImage';
import { app, byId } from '@/ui/appContext';
import { counters } from '@/ui/views';
import { getDialog, openDialog } from '@/ui/dialog';
import { renderPerson } from '@/ui/cardView';

let sharePicture: HTMLCanvasElement | null = null;
let hostDownloads: any = null;
try {
  (window as any).claude?.use?.('downloads').then(
    (d: any) => {
      hostDownloads = d;
    },
    () => {},
  );
} catch {}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  const area = document.createElement('textarea');
  area.value = text;
  area.style.cssText = 'position:fixed;opacity:0';
  getDialog().appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {}
  area.remove();
  return ok;
}

function savePicture(canvas: HTMLCanvasElement, button: HTMLButtonElement): void {
  if (button.disabled) return;
  button.disabled = true;
  const origText = button.textContent || '保存图片';
  const restore = (label: string, ms = 1800) => {
    button.textContent = label;
    setTimeout(() => {
      if (button.isConnected) {
        button.textContent = origText;
        button.disabled = false;
      }
    }, ms);
  };
  const failed = () => {
    button.disabled = false;
    button.textContent = '长按图片保存';
  };
  canvas.toBlob(async (blob) => {
    if (!blob) {
      failed();
      return;
    }
    if (hostDownloads) {
      for (const data of [blob, canvas.toDataURL('image/png')]) {
        try {
          await hostDownloads.save({ filename: 'card.png', data });
          restore('已保存 ✓');
          return;
        } catch (e: any) {
          if (/declin|cancel|abort/i.test(String(e?.code ?? e?.name ?? e?.message))) {
            button.disabled = false;
            return;
          }
        }
      }
    }
    const file = new File([blob], 'card.png', { type: 'image/png' });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        restore('已分享 ✓');
        return;
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        button.disabled = false;
        return;
      }
    }
    if (hostDownloads || window.self !== window.top) {
      failed();
      return;
    }
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'card.png';
      getDialog().appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      restore('已保存 ✓');
    } catch {
      failed();
    }
  }, 'image/png');
}

let giftPending: { key: string; wish: number; code: string } | null = null;

export function openGift(): void {
  giftPending = null;
  openDialog(
    '礼物',
    `<p class="gift-lead">领取其他人分享给你的卡！</p><textarea class="gift-input" id="giftInput" rows="2" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="粘贴代码"></textarea><div class="share-actions"><button type="button" class="claim" data-gift="photo">从相册导入</button><button type="button" class="claim" data-gift="claim">领取</button></div><p class="gift-quota" id="giftQuota">${giftQuota(giftToday())}</p><p class="gift-message" id="giftMessage" role="status"></p><input type="file" id="giftFile" accept="image/*" hidden>`,
  );
}

function redeemGift(text: string): void {
  const say = (t: string) => {
    byId('giftMessage').textContent = t;
  };
  const today = giftToday();
  byId('giftQuota').textContent = giftQuota(today);
  if (today.count >= GIFT_DAILY_LIMIT) {
    say('今日礼物已领完');
    return;
  }
  const card = giftSeal.decode(text);
  let identity: any = null;
  try {
    identity = card && identityOf(card.id);
  } catch {}
  if (!identity || !card || card.age > identity.maxAge) {
    say('无法识别');
    return;
  }
  const key = card.id + ':' + card.age;
  if (save.keys.includes(key)) {
    say('已拥有这张卡');
    return;
  }
  const person = applyWish(loadPerson(key), card.wish);
  giftPending = { key, wish: card.wish, code: giftSeal.encode(card.id, card.age, card.wish) };
  sfx('flip');
  openDialog(
    '礼物',
    `<img class="share-picture" alt="" src="${giftPicture(person, giftPending.code).toDataURL('image/png')}"><div class="share-actions"><button type="button" class="claim" data-gift="confirm">确认领取</button></div><p class="gift-quota">${giftQuota(today)}</p><p class="gift-message" id="giftMessage" role="status"></p>`,
  );
}

function confirmGift(button: HTMLButtonElement): void {
  const pending = giftPending;
  if (!pending || button.disabled) return;
  const today = giftToday();
  button.disabled = true;
  if (today.count >= GIFT_DAILY_LIMIT) {
    byId('giftMessage').textContent = '今日礼物已领完';
    return;
  }
  giftPending = null;
  const { key, wish } = pending;
  if (save.keys.includes(key)) {
    byId('giftMessage').textContent = '已拥有这张卡';
    return;
  }
  const base = loadPerson(key);
  const person = applyWish(base, wish);
  save.keys.push(key);
  if (wish && wish !== base.wishId) save.cardWishes[key] = wish;
  (save.gifted ??= []).push(key);
  today.count++;
  save.trophy.n.gifts = (save.trophy.n.gifts ?? 0) + 1;
  app.hooks.addCharge([person.tier]);
  storeSave();
  counters();
  app.hooks.renderLevel();
  getDialog().close();
  app.revealQueue = [];
  renderPerson(loadCollectedPerson(key), 'gift', true);
}

export function bindShareGiftEvents(): void {
  const shareButton = byId('shareButton');
  shareButton.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="3.5" width="11" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5.5 7.5v11a2 2 0 0 0 2 2h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>分享</span>`;

  shareButton.addEventListener('click', () => {
    if (!app.viewed) return;
    const key = personKey(app.viewed);
    if (isNamesakeCard(key)) return;
    if (isGifted(key)) {
      sfx('softDeny');
      openDialog('分享', '<p>只能分享自己打开卡包获得的卡片</p>');
      return;
    }
    const code = giftSeal.encode(app.viewed.id, app.viewed.age, save.cardWishes[key] ?? 0);
    sharePicture = giftPicture(app.viewed, code, byId('personName').textContent ?? '');
    sfx('shutter');
    openDialog(
      '分享',
      `<p class="share-sub">让其他人也拥有这张卡！</p><img class="share-picture" alt="" src="${sharePicture.toDataURL('image/png')}"><p class="share-code">${code}</p><div class="share-actions"><button type="button" class="claim" data-share="save">保存图片</button><button type="button" class="claim" data-share="copy" data-code="${code}">复制代码</button></div><p class="share-note">分享不会使你失去这张卡，其他人可以通过首页的礼物入口领取</p>`,
    );
    app.hooks.trophyBump('shares');
  });

  byId('giftButton').addEventListener('click', () => {
    if (app.opening || app.batchOpening || app.chestBusy) return;
    sfx('nav');
    openGift();
  });

  const dialog = getDialog();
  dialog.addEventListener('click', (event) => {
    const share = (event.target as Element).closest<HTMLButtonElement>('[data-share]');
    const gift = (event.target as Element).closest<HTMLButtonElement>('[data-gift]');
    if (share?.dataset.share === 'copy') {
      sfx('tick');
      const orig = share.dataset.origLabel ?? share.textContent ?? '复制代码';
      share.dataset.origLabel = orig;
      copyText(share.dataset.code ?? '').then((ok) => {
        share.textContent = ok ? '已复制 ✓' : '复制失败';
        setTimeout(() => {
          if (share.isConnected) share.textContent = orig;
        }, 2000);
      });
    }
    if (share?.dataset.share === 'save' && sharePicture) {
      sfx('shutter');
      savePicture(sharePicture, share);
    }
    if (gift?.dataset.gift === 'claim') redeemGift((byId('giftInput') as HTMLTextAreaElement).value);
    if (gift?.dataset.gift === 'photo') {
      const today = giftToday();
      byId('giftQuota').textContent = giftQuota(today);
      if (today.count >= GIFT_DAILY_LIMIT) {
        byId('giftMessage').textContent = '今日礼物已领完';
        return;
      }
      byId('giftFile').click();
    }
    if (gift?.dataset.gift === 'confirm') confirmGift(gift);
  });

  dialog.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement;
    if (target.id !== 'giftFile') return;
    const file = target.files?.[0];
    if (!file) return;
    const image = new Image();
    const url = URL.createObjectURL(file);
    target.value = '';
    const active = () => dialog.open && byId('giftFile') === target;
    image.onload = () => {
      URL.revokeObjectURL(url);
      if (!active()) return;
      const code = readGiftPicture(image);
      if (code) redeemGift(code);
      else byId('giftMessage').textContent = '无法识别';
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      if (active()) byId('giftMessage').textContent = '无法识别';
    };
    image.src = url;
  });
}
