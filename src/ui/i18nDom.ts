import type { LocaleCode } from '@/types/game';
import { clearCardMetaCache } from '@/core/collections';
import { HAN, LANG_KEY, ensureLocaleLoaded, getLang, setLangCode, tr } from '@/core/i18n';
import { byId } from '@/ui/appContext';

const I18N_ATTRS = ['aria-label', 'title', 'placeholder', 'alt'] as const;
const i18nSrc = new WeakMap<Node, { src: string; out: string }>();
const I18N_SKIP: NodeFilter = {
  acceptNode: (n) =>
    n.nodeName === 'SCRIPT' || n.nodeName === 'STYLE' || (n as Element).id === 'binderSort'
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT,
};

let i18nObserver: MutationObserver | null = null;

function trAttrs(el: Element): void {
  if (el.id === 'binderSort') return;
  for (const a of I18N_ATTRS) {
    const v = el.getAttribute(a);
    if (!v) continue;
    const key = '__i18n_' + a;
    const known = (el as any)[key];
    if (known && v === known.out) continue;
    if (!HAN.test(v)) continue;
    const out = tr(v);
    (el as any)[key] = { src: v, out };
    if (out !== v) el.setAttribute(a, out);
  }
}

export function trNode(node: Node): void {
  if ((node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest('#binderSort')) return;
  if (node.nodeType === 3) {
    const v = node.nodeValue ?? '';
    const known = i18nSrc.get(node);
    if (known && v === known.out) return;
    const src = known && v === known.out ? known.src : v;
    if (!HAN.test(src) && !known) return;
    const out = tr(src);
    i18nSrc.set(node, { src, out });
    if (out !== v) node.nodeValue = out;
  } else if (node.nodeType === 1) {
    const el = node as Element;
    if (el.closest('script,style')) return;
    trAttrs(el);
    const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, I18N_SKIP);
    let n = w.nextNode();
    while (n) {
      if (n.nodeType === 3) trNode(n);
      else if (n !== node) {
        const childEl = n as Element;
        for (const a of I18N_ATTRS) {
          if (childEl.hasAttribute(a)) trAttrs(childEl);
        }
      }
      n = w.nextNode();
    }
  }
}

export function i18nWatch(): void {
  i18nObserver?.disconnect();
  if (getLang() === 'zh') return;
  trNode(document.body);
  i18nObserver = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') trNode(m.target);
      else if (m.type === 'attributes') trAttrs(m.target as Element);
      else {
        for (const n of m.addedNodes) {
          if (n.nodeType === 3 || (n.nodeType === 1 && !(n as Element).closest?.('script,style'))) trNode(n);
        }
      }
    }
  });
  i18nObserver.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...I18N_ATTRS],
  });
}

export function i18nRestore(): void {
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, I18N_SKIP);
  let n: Node | null = w.currentNode;
  while (n) {
    if (n.nodeType === 3) {
      const k = i18nSrc.get(n);
      if (k && n.nodeValue === k.out) n.nodeValue = k.src;
      i18nSrc.delete(n);
    } else if (n.nodeType === 1) {
      const el = n as Element;
      for (const a of I18N_ATTRS) {
        const k = (el as any)['__i18n_' + a];
        if (k && el.getAttribute(a) === k.out) el.setAttribute(a, k.src);
        delete (el as any)['__i18n_' + a];
      }
    }
    n = w.nextNode();
  }
}

export async function setLang(code: LocaleCode, persist = true): Promise<void> {
  await ensureLocaleLoaded(code);
  clearCardMetaCache();
  i18nObserver?.disconnect();
  i18nRestore();
  setLangCode(code);
  document.documentElement.lang = code;
  const heading = byId('gameTitle');
  heading.firstElementChild!.textContent = tr('1000亿');
  if (heading.lastChild) heading.lastChild.nodeValue = tr('分之一');
  byId('gameTagline').textContent = tr('从地球历史上的所有人类中抽一个！');
  document.title = tr('1000亿分之一');
  const openTabText = code === 'en' ? 'Open' : code === 'zh-Hant' ? '開包' : '开包';
  const homeTabLabel = document.getElementById('homeTabLabel');
  if (homeTabLabel) homeTabLabel.textContent = openTabText;
  document.getElementById('homeButton')?.setAttribute('aria-label', openTabText);
  if (persist) {
    try {
      localStorage.setItem(LANG_KEY, code);
    } catch {}
  }
  i18nWatch();
  document.dispatchEvent(new Event('langchange'));
}
