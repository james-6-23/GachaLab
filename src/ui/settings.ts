import type { LocaleCode, SaveData } from '@/types/game';
import { LANGS, getLang, tr } from '@/core/i18n';
import { isSoundTheme, prefs, savePrefs } from '@/core/prefs';
import { clearCardMetaCache } from '@/core/collections';
import {
  encodeSaveCode,
  exportSavePayload,
  parseSaveImport,
  replaceSaveData,
  resetSaveData,
  save,
  storeSave,
} from '@/core/store';
import { LANG_ICON, brandLogoSvg, icon } from '@/render/icons';
import { sfx, suspendAudio } from '@/render/audio';
import { switchBgmTheme, syncBgmState } from '@/render/bgm';
import {
  kickMini,
  miniCache,
  miniPack,
  packLabels,
  packThumbs,
  paintPackTextures,
  swap3d,
  wakePack,
} from '@/render/pack3d';
import { app, byId } from '@/ui/appContext';
import { setLang, trNode } from '@/ui/i18nDom';
import { tabIds, updateMusic, updateSound } from '@/ui/views';
import { getDialog, openDialog, setDialogHeaderExtra } from '@/ui/dialog';
import { renderPerson } from '@/ui/cardView';
import { renderTray } from '@/ui/tray';
import { renderBinder } from '@/ui/binder';
import { renderMarket } from '@/ui/market';
import { chestResetTex, renderLevel } from '@/ui/levelChest';
import { renderTrophies } from '@/ui/trophy';
import { getSettingsCloudBannerHtml } from '@/ui/account';
import { getCachedRuntimeConfig } from '@/cloud/runtimeConfig';

export function paintLangButton(): void {
  const lang = getLang();
  byId('langButton').innerHTML = LANG_ICON + `<span>${LANGS.find(([c]) => c === lang)?.[1] ?? ''}</span>`;
}

export function paintAboutButton(): void {
  const button = byId('aboutButton');
  button.innerHTML = icon('info');
  button.setAttribute('aria-label', tr('关于'));
}

export function updateFastModePill(): void {
  const pill = document.getElementById('fastModePill');
  if (!pill) return;
  pill.setAttribute('aria-pressed', String(prefs.fastMode));
  pill.classList.toggle('is-on', prefs.fastMode);
}

function settingsBodyHtml(): string {
  const curLang = getLang();
  const cfg = getCachedRuntimeConfig();
  const isCloudDb = cfg.features.cloudSave;
  const cloudBanner = getSettingsCloudBannerHtml();

  const localBackupCardHtml = !isCloudDb
    ? `<div class="setting-card setting-backup-card">
        <div class="setting-head">
          <strong>存档备份与恢复</strong>
          <p>当前进度：${save.level.lv} 级 · ${save.keys.length} 张卡 · 史料 ${save.chronicles ?? 0}</p>
        </div>
        <div class="backup-actions">
          <button type="button" class="backup-btn" data-save-action="download">导出 JSON 文件</button>
          <button type="button" class="backup-btn" data-save-action="copy">复制存档码</button>
          <button type="button" class="backup-btn" data-save-action="toggle-import">导入存档</button>
          <button type="button" class="backup-btn backup-btn--danger" data-save-action="reset">清空重来</button>
        </div>
        <div class="backup-import-box" id="backupImportBox" hidden>
          <textarea id="backupImportInput" class="backup-textarea" rows="3" aria-label="粘贴存档码或 JSON 内容" placeholder="粘贴 100B2:... 存档码或 JSON 内容，或点击下方选择备份文件"></textarea>
          <div class="backup-import-row">
            <label class="backup-file-label">
              <input type="file" id="backupFileInput" class="sr-only" accept=".json,.txt,application/json,text/plain">
              <span>选择备份文件</span>
            </label>
            <button type="button" class="backup-btn backup-btn--primary" data-save-action="parse-import">校验并导入</button>
          </div>
          <div class="backup-preview" id="backupPreview" hidden></div>
        </div>
        <p class="backup-status" id="backupStatus" role="status"></p>
      </div>`
    : '';

  return `<div class="settings-panel settings-panel--wide">
    <div class="settings-col settings-col--left">
      <div class="settings-group-label">抽卡与演出偏好</div>

      <div class="setting-card">
        <div class="setting-head">
          <strong>开卡速度</strong>
          <p>快速模式大幅缩短撕封口、翻卡、开宝箱与连开耗时</p>
        </div>
        <div class="setting-seg" role="group" aria-label="开卡速度">
          <button type="button" data-pref-speed="normal" aria-pressed="${!prefs.fastMode}"><span>标准模式</span></button>
          <button type="button" data-pref-speed="fast" aria-pressed="${prefs.fastMode}">${icon('bolt')}<span>快速模式</span></button>
        </div>
      </div>

      <div class="setting-card">
        <div class="setting-head">
          <strong>多张卡包展示</strong>
          <p>多张卡包与连抽开出后全部平铺逐张翻开</p>
        </div>
        <div class="setting-seg" role="group" aria-label="多张卡包展示">
          <button type="button" data-pref-spread="true" aria-pressed="${prefs.multiCardSpread}">${icon('grid')}<span>平铺连开</span></button>
          <button type="button" data-pref-spread="false" aria-pressed="${!prefs.multiCardSpread}">${icon('stack')}<span>单张堆叠</span></button>
        </div>
      </div>

      <div class="setting-row${prefs.fastMode ? '' : ' is-subtle'}" id="settingHighCeremonyRow">
        <div class="setting-head">
          <strong>快速模式保留高稀有度演出</strong>
          <p>抽到 SSR / UR 时仍呈现闪耀庆典</p>
        </div>
        <button type="button" class="toy-switch" role="switch" aria-checked="${prefs.keepHighCeremony}" data-pref-toggle="keepHighCeremony" aria-label="快速模式保留高稀有度演出"><i></i></button>
      </div>

      <div class="setting-row">
        <div class="setting-head">
          <strong>连抽前二次确认</strong>
          <p>连续开启 3 包以上前弹出确认并可选择 5 连抽</p>
        </div>
        <button type="button" class="toy-switch" role="switch" aria-checked="${!prefs.skipBatchConfirm}" data-pref-toggle="confirmBatch" aria-label="连抽前二次确认"><i></i></button>
      </div>
    </div>

    <div class="settings-col settings-col--right">
      <div class="settings-group-label">视听与界面语言</div>

      <div class="settings-audio-grid">
        <div class="setting-row setting-row--compact">
          <div class="setting-head">
            <strong>游戏音效</strong>
            <p>撕纸、翻卡与升级音效</p>
          </div>
          <button type="button" class="toy-switch" role="switch" aria-checked="${save.sound}" data-pref-toggle="sound" aria-label="游戏音效"><i></i></button>
        </div>
        <div class="setting-row setting-row--compact">
          <div class="setting-head">
            <strong>背景音乐</strong>
            <p id="settingBgmDesc">${prefs.soundTheme === 'hearthstone' ? '炉火酒馆 6/8 凯尔特配乐' : '星河漫步 D 大调配乐'}</p>
          </div>
          <button type="button" class="toy-switch" role="switch" aria-checked="${prefs.music}" data-pref-toggle="music" aria-label="背景音乐"><i></i></button>
        </div>
      </div>

      <div class="setting-card">
        <div class="setting-head">
          <strong>音效风格</strong>
          <p>切换酒馆木桌拍牌与传说号角，或经典星河清脆铃音</p>
        </div>
        <div class="setting-seg" role="group" aria-label="音效风格">
          <button type="button" data-pref-sound-theme="hearthstone" aria-pressed="${prefs.soundTheme === 'hearthstone'}">${icon('flame')}<span>炉石酒馆</span></button>
          <button type="button" data-pref-sound-theme="chronicle" aria-pressed="${prefs.soundTheme === 'chronicle'}">${icon('sparkle')}<span>星河原声</span></button>
        </div>
      </div>

      <div class="setting-card setting-lang-card">
        <div class="setting-head">
          <strong>界面语言</strong>
          <p>即时切换简体中文、繁體中文与 English</p>
        </div>
        <div class="setting-seg setting-seg--3" role="group" aria-label="界面语言">
          ${LANGS.map(
            ([code, name]) =>
              `<button type="button" data-settings-lang="${code}" lang="${code}" aria-pressed="${code === curLang}"><span>${name}</span></button>`,
          ).join('')}
        </div>
      </div>

      <div class="settings-group-label">${isCloudDb ? '云端账号与实时存档' : '本地存档备份'}</div>

      ${cloudBanner}
      ${localBackupCardHtml}
    </div>
  </div>`;
}

let resetSettingsStateHook: (() => void) | null = null;

export function showSettings(): void {
  if (app.opening || app.batchOpening || app.chestBusy) return;
  resetSettingsStateHook?.();
  openDialog('设置', settingsBodyHtml(), null, {
    size: 'wide',
    kind: 'settings',
    headerExtra: `<span class="dialog-head-pill">Lv.${save.level.lv} · ${save.keys.length} 张收录</span>`,
  });
  if (getLang() !== 'zh') {
    trNode(byId('dialogBody'));
    const extra = document.getElementById('dialogHeadExtra');
    if (extra) trNode(extra);
  }
}

export function showAbout(): void {
  if (app.opening || app.batchOpening || app.chestBusy) return;
  const isCloudDb = getCachedRuntimeConfig().features.cloudSave;
  openDialog(
    '关于',
    `<div class="about-brand-hero">
      <span class="about-brand-mark" aria-hidden="true">${brandLogoSvg()}</span>
      <div class="about-brand-copy">
        <strong>1000亿分之一</strong>
        <p><span>人类历史卡册</span><span aria-hidden="true"> · </span><span>从地球历史上的所有人类中抽一个！</span></p>
      </div>
    </div>
    <div class="about-info-cards">
      <section class="about-info-card">
        <h3>${icon('shield')}<span>隐私与存档说明</span></h3>
        <p>${
          isCloudDb
            ? '本服采用纯用户名与密码体系，不收集真实邮箱或手机号；你的图鉴、奖杯与设置会自动同步至当前服务器云端，并可在账号页自由控制是否公开图鉴或接收好友赠卡。'
            : '单机模式下全部收藏与偏好仅保存在当前浏览器本地存储，不向任何外部服务器上传个人数据；建议在设置中定期导出备份。'
        }</p>
      </section>
      <section class="about-info-card">
        <h3>${icon('info')}<span>灵感致敬与说明</span></h3>
        <p>核心创意与世界观致敬原网站 <a href="https://100bcards.com" target="_blank" rel="noopener noreferrer">100bcards.com</a>，在此基础上扩展了史料工坊、文明地图、云端同步与好友火漆赠卡体验。</p>
      </section>
    </div>`,
  );
  if (getLang() !== 'zh') trNode(byId('dialogBody'));
}

export function fitTitle(): void {
  const h = byId('gameTitle');
  h.style.fontSize = '';
  const parentWidth = h.parentElement?.clientWidth ?? 0;
  const room = (parentWidth > 120 ? parentWidth : document.documentElement.clientWidth) - 24;
  const r = document.createRange();
  r.selectNodeContents(h);
  let size = parseFloat(getComputedStyle(h).fontSize);
  for (let n = 0; n < 30 && r.getBoundingClientRect().width > room && size > 18; n++) {
    size -= 1;
    h.style.fontSize = size + 'px';
  }
}

export function fitDock(): void {
  const entries = Array.from(document.querySelectorAll<HTMLElement>('.home-entries .entry:not([hidden])'));
  entries.forEach((e) => {
    e.style.fontSize = '';
  });
  if (!entries.length || window.innerWidth >= 960) return;
  let size = parseFloat(getComputedStyle(entries[0]).fontSize);
  const over = () => entries.some((e) => e.scrollWidth > e.clientWidth + 1);
  for (let n = 0; n < 14 && over() && size > 9; n++) {
    size -= 0.5;
    entries.forEach((e) => {
      e.style.fontSize = size + 'px';
    });
  }
}

export function bindSettingsEvents(): void {
  app.hooks.fitDock = fitDock;

  const dialog = getDialog();
  const levelDialog = byId('levelDialog');

  // Batch lock active only during chest collection sequence (allow Skip button & audio toggles).
  const stop = (e: Event) => {
    if (app.chestBusy && e.isTrusted) {
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest('#chestSkipBtn, #soundButton, #musicButton, #fastModePill')) return;
      if (e.type === 'keydown' && (e as KeyboardEvent).key === 'Escape') {
        document.getElementById('chestSkipBtn')?.click();
        return;
      }
      if (e.cancelable) e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  for (const type of [
    'pointerdown',
    'pointerup',
    'pointermove',
    'touchstart',
    'touchmove',
    'touchend',
    'click',
    'dblclick',
    'contextmenu',
    'wheel',
    'keydown',
    'keyup',
  ]) {
    document.addEventListener(type, stop, { capture: true, passive: false });
  }

  // Mobile home buttons: dispatch one click at touch-end instead of relying on delayed Safari clicks.
  {
    const selector = '#homeView button:not(#pouch),#blessingSprite,#todayStrip,#dailyStrip,#soundButton,#musicButton,#settingsButton,#inboxButton,#accountButton,#fastModePill,#sharedDock button';
    let tap: { b: HTMLButtonElement; id: number; x: number; y: number } | null = null;
    let lastTap: { b: HTMLButtonElement; at: number } | null = null;
    const eligible = (b: Element | null): b is HTMLButtonElement =>
      b instanceof HTMLButtonElement && !b.disabled && !b.closest('[hidden]') && getComputedStyle(b).visibility === 'visible';
    document.addEventListener(
      'touchstart',
      (e) => {
        tap = null;
        if (
          app.chestBusy ||
          !Object.prototype.hasOwnProperty.call(tabIds, app.screen) ||
          dialog.open ||
          !levelDialog.hidden ||
          e.touches.length !== 1
        ) {
          return;
        }
        const b = (e.target as Element).closest?.(selector) ?? null;
        if (!eligible(b)) return;
        const t = e.changedTouches[0];
        if (t) tap = { b, id: t.identifier, x: t.clientX, y: t.clientY };
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'touchmove',
      (e) => {
        if (!tap) return;
        const t = Array.from(e.touches).find((touch) => touch.identifier === tap!.id);
        if (e.touches.length !== 1 || !t || Math.hypot(t.clientX - tap.x, t.clientY - tap.y) > 14) tap = null;
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'touchcancel',
      () => {
        tap = null;
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'touchend',
      (e) => {
        const a = tap;
        tap = null;
        if (
          !a ||
          app.chestBusy ||
          !Object.prototype.hasOwnProperty.call(tabIds, app.screen) ||
          dialog.open ||
          !levelDialog.hidden ||
          e.touches.length ||
          !eligible(a.b)
        ) {
          return;
        }
        const t = Array.from(e.changedTouches).find((touch) => touch.identifier === a.id);
        if (!t || Math.hypot(t.clientX - a.x, t.clientY - a.y) > 14) return;
        const r = a.b.getBoundingClientRect();
        if (t.clientX < r.left - 8 || t.clientX > r.right + 8 || t.clientY < r.top - 8 || t.clientY > r.bottom + 8) return;
        if (e.cancelable) e.preventDefault();
        lastTap = { b: a.b, at: performance.now() };
        a.b.click();
      },
      { capture: true, passive: false },
    );
    document.addEventListener(
      'click',
      (e) => {
        if (
          e.isTrusted &&
          lastTap &&
          performance.now() - lastTap.at < 750 &&
          (e.target as Element).closest?.(selector) === lastTap.b
        ) {
          lastTap = null;
          if (e.cancelable) e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      { capture: true },
    );
  }

  // Pinch-to-zoom is preserved for WCAG 1.4.4 accessibility (individual interactive controls use touch-action: manipulation).

  document.addEventListener('langchange', paintLangButton);
  document.addEventListener('langchange', paintAboutButton);

  updateFastModePill();
  document.addEventListener('prefschange', updateFastModePill);

  const fastModeTip = document.getElementById('fastModeTip');
  const hideFastTip = (markSeen = true) => {
    if (fastModeTip) fastModeTip.hidden = true;
    if (markSeen && !prefs.fastTipSeen) savePrefs({ fastTipSeen: true });
  };
  app.hooks.noteFastSkip = () => {
    if (prefs.fastMode || prefs.fastTipSeen) return;
    const next = prefs.skipCount + 1;
    savePrefs({ skipCount: next });
    if (next >= 3 && fastModeTip) {
      fastModeTip.hidden = false;
      if (getLang() !== 'zh') trNode(fastModeTip);
    }
  };

  document.getElementById('fastModePill')?.addEventListener('click', () => {
    const nextFast = !prefs.fastMode;
    savePrefs({ fastMode: nextFast, ...(nextFast ? { fastTipSeen: true } : {}) });
    hideFastTip(false);
    sfx('speedToggle', nextFast ? 1 : 0);
  });
  document.getElementById('fastTipEnable')?.addEventListener('click', () => {
    savePrefs({ fastMode: true, fastTipSeen: true });
    hideFastTip(false);
    sfx('speedToggle', 1);
  });
  document.getElementById('fastTipDismiss')?.addEventListener('click', () => {
    hideFastTip(true);
    sfx('tick');
  });

  document.querySelectorAll<HTMLElement>('[data-open-settings]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (app.opening || app.batchOpening || app.chestBusy) return;
      sfx('nav');
      showSettings();
    });
  });

  document.getElementById('brandHomeButton')?.addEventListener('click', () => {
    byId('homeButton').click();
  });

  byId('aboutButton').addEventListener('click', () => {
    if (app.opening || app.batchOpening || app.chestBusy) return;
    sfx('nav');
    showAbout();
  });

  byId('langButton').addEventListener('click', () => {
    if (app.opening || app.batchOpening || app.chestBusy) return;
    const lang = getLang();
    sfx('nav');
    openDialog(
      '语言',
      `<div class="lang-list">${LANGS.map(([code, name]) => `<button type="button" class="lang-item${code === lang ? ' on' : ''}" data-lang="${code}" lang="${code}">${name}</button>`).join('')}</div>`,
    );
  });

  let pendingImportSave: SaveData | null = null;
  let resetArmed = false;

  const resetSettingsState = () => {
    pendingImportSave = null;
    resetArmed = false;
  };
  resetSettingsStateHook = resetSettingsState;
  dialog.addEventListener('close', resetSettingsState);

  const copyTextSafe = async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;left:-9999px;opacity:0';
    dialog.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {}
    area.remove();
    return ok;
  };

  const patchSettingsControlsInPlace = () => {
    const body = byId('dialogBody');
    body.querySelectorAll<HTMLElement>('[data-pref-speed]').forEach((el) => {
      el.setAttribute('aria-pressed', String((el.dataset.prefSpeed === 'fast') === prefs.fastMode));
    });
    body.querySelectorAll<HTMLElement>('[data-pref-spread]').forEach((el) => {
      el.setAttribute('aria-pressed', String((el.dataset.prefSpread === 'true') === prefs.multiCardSpread));
    });
    body.querySelectorAll<HTMLElement>('[data-pref-sound-theme]').forEach((el) => {
      el.setAttribute('aria-pressed', String(el.dataset.prefSoundTheme === prefs.soundTheme));
    });
    const bgmDesc = document.getElementById('settingBgmDesc');
    if (bgmDesc) {
      bgmDesc.textContent = tr(
        prefs.soundTheme === 'hearthstone' ? '炉火酒馆 6/8 凯尔特配乐' : '星河漫步 D 大调配乐',
      );
    }
    const highRow = document.getElementById('settingHighCeremonyRow');
    if (highRow) highRow.classList.toggle('is-subtle', !prefs.fastMode);
    const setSwitch = (name: string, val: boolean) => {
      const btn = body.querySelector<HTMLElement>(`[data-pref-toggle="${name}"]`);
      if (btn) btn.setAttribute('aria-checked', String(val));
    };
    setSwitch('keepHighCeremony', prefs.keepHighCeremony);
    setSwitch('confirmBatch', !prefs.skipBatchConfirm);
    setSwitch('sound', save.sound);
    setSwitch('music', prefs.music);
  };

  const rerenderSettingsDialog = () => {
    resetSettingsState();
    const body = byId('dialogBody');
    body.innerHTML = settingsBodyHtml();
    setDialogHeaderExtra(`<span class="dialog-head-pill">Lv.${save.level.lv} · ${save.keys.length} 张收录</span>`);
    if (getLang() !== 'zh') {
      trNode(body);
      const extra = document.getElementById('dialogHeadExtra');
      if (extra) trNode(extra);
    }
  };

  const setBackupStatus = (msg: string, isError = false) => {
    const el = document.getElementById('backupStatus');
    if (!el) return;
    el.textContent = tr(msg);
    el.classList.toggle('is-error', isError);
  };

  const applySaveAndReload = (next: SaveData | null) => {
    clearCardMetaCache();
    if (next) replaceSaveData(next);
    else resetSaveData();
    location.reload();
  };

  byId('dialogBody').addEventListener('change', (event) => {
    const fileInput = (event.target as Element).closest<HTMLInputElement>('#backupFileInput');
    if (!fileInput || !fileInput.files?.[0]) return;
    const file = fileInput.files[0];
    fileInput.value = '';
    const reader = new FileReader();
    reader.onerror = () => {
      pendingImportSave = null;
      sfx('softDeny');
      setBackupStatus('读取备份文件失败，请重试', true);
    };
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const area = document.getElementById('backupImportInput') as HTMLTextAreaElement | null;
      if (area) area.value = text;
      const parsed = parseSaveImport(text);
      const preview = document.getElementById('backupPreview');
      if (!parsed) {
        pendingImportSave = null;
        if (preview) preview.hidden = true;
        sfx('softDeny');
        setBackupStatus('文件格式无效，请选择正确的备份文件', true);
        return;
      }
      pendingImportSave = parsed;
      sfx('tick');
      if (preview) {
        preview.hidden = false;
        preview.innerHTML = `<span>已解析：<b>${parsed.level.lv} 级</b> · <b>${parsed.keys.length}</b> 张卡 · <b>${parsed.draws}</b> 包</span><button type="button" class="backup-btn backup-btn--confirm" data-save-action="confirm-import">确认覆盖当前存档</button>`;
        if (getLang() !== 'zh') trNode(preview);
      }
      setBackupStatus('校验通过，点击确认即可恢复存档');
    };
    reader.readAsText(file);
  });

  byId('dialogBody').addEventListener('click', (event) => {
    const target = event.target as Element;
    const saveAction = target.closest<HTMLElement>('[data-save-action]')?.dataset.saveAction;
    if (saveAction) {
      if (getCachedRuntimeConfig().features.cloudSave) return;
      if (saveAction === 'download') {
        sfx('shutter');
        const blob = new Blob([exportSavePayload(save)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const stamp = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `gachalab-save-${stamp}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setBackupStatus('已导出存档 JSON 文件 ✓');
      } else if (saveAction === 'copy') {
        const code = encodeSaveCode(save);
        void copyTextSafe(code).then((ok) => {
          if (ok) {
            sfx('tick');
            setBackupStatus('已复制存档码到剪贴板 ✓');
          } else {
            sfx('softDeny');
            setBackupStatus('复制失败，请使用「导出 JSON 文件」', true);
          }
        });
      } else if (saveAction === 'toggle-import') {
        sfx('tick');
        const box = document.getElementById('backupImportBox');
        if (box) box.hidden = !box.hidden;
      } else if (saveAction === 'parse-import') {
        const area = document.getElementById('backupImportInput') as HTMLTextAreaElement | null;
        const parsed = parseSaveImport(area?.value ?? '');
        const preview = document.getElementById('backupPreview');
        if (!parsed) {
          pendingImportSave = null;
          if (preview) preview.hidden = true;
          sfx('softDeny');
          setBackupStatus('无法识别存档内容，请检查是否粘贴完整', true);
          return;
        }
        pendingImportSave = parsed;
        sfx('tick');
        if (preview) {
          preview.hidden = false;
          preview.innerHTML = `<span>已解析：<b>${parsed.level.lv} 级</b> · <b>${parsed.keys.length}</b> 张卡 · <b>${parsed.draws}</b> 包</span><button type="button" class="backup-btn backup-btn--confirm" data-save-action="confirm-import">确认覆盖当前存档</button>`;
          if (getLang() !== 'zh') trNode(preview);
        }
        setBackupStatus('校验通过，点击确认即可恢复存档');
      } else if (saveAction === 'confirm-import' && pendingImportSave) {
        sfx('trophyUnlock', 2);
        applySaveAndReload(pendingImportSave);
      } else if (saveAction === 'reset') {
        const btn = target.closest<HTMLButtonElement>('[data-save-action="reset"]');
        if (!resetArmed) {
          resetArmed = true;
          sfx('softDeny');
          if (btn) btn.textContent = tr('再点一次确认清空');
          setBackupStatus('警告：清空前建议先导出备份，再次点击将重置全部进度', true);
        } else {
          sfx('nav');
          applySaveAndReload(null);
        }
      }
      return;
    }
    const speedBtn = target.closest<HTMLElement>('[data-pref-speed]');
    if (speedBtn) {
      const fast = speedBtn.dataset.prefSpeed === 'fast';
      if (prefs.fastMode !== fast) {
        savePrefs({ fastMode: fast });
        sfx('speedToggle', fast ? 1 : 0);
        patchSettingsControlsInPlace();
      }
      return;
    }
    const spreadBtn = target.closest<HTMLElement>('[data-pref-spread]');
    if (spreadBtn) {
      const spread = spreadBtn.dataset.prefSpread === 'true';
      if (prefs.multiCardSpread !== spread) {
        savePrefs({ multiCardSpread: spread });
        sfx('tick');
        patchSettingsControlsInPlace();
      }
      return;
    }
    const soundThemeBtn = target.closest<HTMLElement>('[data-pref-sound-theme]');
    if (soundThemeBtn) {
      const nextTheme = soundThemeBtn.dataset.prefSoundTheme;
      if (isSoundTheme(nextTheme) && prefs.soundTheme !== nextTheme) {
        savePrefs({ soundTheme: nextTheme });
        switchBgmTheme();
        sfx('spreadFlip', 2);
        patchSettingsControlsInPlace();
      }
      return;
    }
    const toggleBtn = target.closest<HTMLElement>('[data-pref-toggle]');
    if (toggleBtn) {
      const key = toggleBtn.dataset.prefToggle;
      if (key === 'keepHighCeremony') {
        savePrefs({ keepHighCeremony: !prefs.keepHighCeremony });
        sfx('tick');
        patchSettingsControlsInPlace();
      } else if (key === 'confirmBatch') {
        savePrefs({ skipBatchConfirm: !prefs.skipBatchConfirm });
        sfx('tick');
        patchSettingsControlsInPlace();
      } else if (key === 'sound') {
        const next = !save.sound;
        save.sound = next;
        savePrefs({ sound: next });
        storeSave();
        updateSound();
        if (next) sfx('tick');
        else suspendAudio();
        patchSettingsControlsInPlace();
      } else if (key === 'music') {
        const next = !prefs.music;
        savePrefs({ music: next });
        updateMusic();
        syncBgmState();
        if (next && save.sound) sfx('tick');
        patchSettingsControlsInPlace();
      }
      return;
    }
    const inlineLang = target.closest<HTMLElement>('[data-settings-lang]');
    if (inlineLang) {
      const next = inlineLang.dataset.settingsLang as LocaleCode;
      if (next && next !== getLang()) {
        sfx('tick');
        void setLang(next).then(() => {
          if (dialog.open && dialog.dataset.kind === 'settings') {
            byId('dialogTitle').textContent = tr('设置');
            rerenderSettingsDialog();
          }
        });
      }
      return;
    }
    const b = target.closest<HTMLElement>('[data-lang]');
    if (!b) return;
    sfx('tick');
    dialog.close();
    setLang(b.dataset.lang as LocaleCode);
  });

  document.addEventListener('langchange', () => {
    packThumbs.clear();
    miniCache.clear();
    packLabels.clear();
    if (miniPack.gl) {
      for (const pair of miniPack.tex.values()) {
        for (const t of pair) miniPack.gl.deleteTexture(t);
      }
    }
    miniPack.tex.clear();
    chestResetTex();
    if (swap3d.layers) {
      for (const layer of swap3d.layers) layer.key = null;
    }
    try {
      paintPackTextures();
      wakePack();
    } catch {}
    for (const item of miniPack.items) item.drawnAt = 0;
    kickMini();
    renderTray();
    renderLevel();
    app.hooks.paintBinderSort();
    if (app.screen === 'market') renderMarket();
    if (app.screen === 'workshop') app.hooks.renderWorkshop();
    if (app.screen === 'leaderboard') app.hooks.renderLeaderboard();
    if (app.screen === 'trophy') renderTrophies();
    if (app.screen === 'binder') renderBinder();
    if (app.screen === 'result') {
      if (app.hooks.isSpreadActive()) {
        app.hooks.rerenderSpreadForLang();
      } else if (app.viewed) {
        if (app.resultSource === 'batch' && app.batchOpening) app.hooks.presentBatchCard(app.viewed);
        else renderPerson(app.viewed, app.resultSource, false, null, true);
      }
    }
  });

  document.addEventListener('langchange', () => requestAnimationFrame(fitTitle));
  addEventListener('resize', fitTitle);
  document.addEventListener('langchange', () => requestAnimationFrame(fitDock));
  addEventListener('resize', fitDock);
}
