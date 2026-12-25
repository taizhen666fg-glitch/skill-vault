// ============================================================
// interactions.js —— Skill 仓库交互层（纯原生 JS，无依赖）
// ------------------------------------------------------------
// 设计原则：
// 1. 自包含：所有需要的样式由 ensureInteractionStyles() 注入，
//    不要求改 style.css；颜色走现有 CSS 变量（--blue/--surface 等），
//    深色模式自动跟随。
// 2. 不持有业务状态：导航状态机只管 view/path/detailId，
//    数据增删、同步仍由 main.js 负责，靠回调通知。
// 3. 每个 bind* 都返回 destroy() 解绑函数；整页重渲染的场景下，
//    委托式绑定（bindTabNav / bindDrillDown / bindItemMenu）只需在
//    #app 上绑一次，逐页绑定（bindSearch / bindSheet / createGraph /
//    bindDropZone）每次 render 后绑、render 前 destroy 旧的。
//
// 与现有 main.js 的整合速写（协调者参考）：
//
//   import * as ix from './interactions.js';
//   const nav = ix.createPageNavigator({
//     onNavigate: (s, { direction }) => {
//       view = s.view; path = s.path;
//       detail = s.detailId ? skills.find(k => k.id === s.detailId) : null;
//       render();                                   // 原有 render
//       ix.animatePageIn(app.querySelector('main'), { direction });
//       ix.staggerIn(app, '.row, .card, .panel');
//       afterRender();                              // 见下
//     },
//   });
//   // 只绑一次（事件委托，重渲染不失效）：
//   ix.bindTabNav(app, nav);
//   ix.bindDrillDown(app, {
//     onCategory: c => nav.push(c),
//     onSub: s => nav.push(s),
//     onDetail: id => nav.openDetail(id),
//     onBack: () => nav.back(),
//   });
//   ix.bindItemMenu(app, {                          // 长按/右键菜单
//     selector: '[data-detail]',
//     getItems: el => ix.skillContextItems(skills.find(k => k.id === el.dataset.detail)),
//     onAction: (id, el) => { /* copy -> ix.copyText(...); delete -> ix.deleteWithUndo({...}) */ },
//   });
//   ix.bindKeyboardShortcuts({
//     onFocusSearch: () => document.getElementById('q')?.focus(),
//     onEscape: () => nav.back(),                   // 返回 true 表示已处理
//   });
//   ix.bindPasteTarget(document, {                  // 全局粘贴入库
//     shouldHandle: () => view === 'add',
//     onText: t => { /* ix.detectPasteKind(t) 区分链接/SKILL.md/普通文本 */ },
//     onFiles: files => ingestFiles(files),
//   });
//   // 每次 render 后（元素是新生成的）：
//   function afterRender() {
//     const q = document.getElementById('q');
//     if (q) ix.bindSearch(q, { onQuery: renderSearchResults }); // 含清除按钮
//     const wrap = app.querySelector('.sheet-wrap');
//     if (wrap) ix.bindSheet(wrap, wrap.querySelector('.sheet'),
//       { onClose: () => nav.closeDetail() });
//     const drop = document.getElementById('drop');
//     if (drop) ix.bindDropZone(drop, { onFiles: ingestFiles, onText: handlePasteText });
//     const canvas = document.getElementById('graph');
//     if (canvas) graph = ix.createGraph(canvas, {
//       nodes, edges,                               // 见 createGraph 注释
//       onNodeOpen: n => n.kind === 'skill' ? nav.openDetail(n.id)
//                                           : (nav.go('categories'), nav.push(n.label)),
//     });
//   }
// ============================================================

/* ---------------- 基础小工具 ---------------- */

/** HTML 转义（与 main.js 的 esc 等价，导出方便复用）。 */
export function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const prefersReducedMotion = () =>
  typeof matchMedia !== 'undefined' &&
  matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 轻震动反馈（安卓 WebView 有效，桌面无副作用）。 */
export function haptic(ms = 10) {
  try { navigator.vibrate?.(ms); } catch { /* 忽略 */ }
}

/**
 * 复制文本到剪贴板。优先 Clipboard API，失败回退 execCommand。
 * 返回 Promise<boolean> 是否成功。
 */
export async function copyText(text) {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

/* ---------------- 样式注入（幂等） ---------------- */

let stylesInjected = false;

/**
 * 注入交互层样式。所有 bind* / show* 函数都会自动调用，
 * 一般不用手动调；手动调也安全（只注入一次）。
 * 样式全部走现有 CSS 变量，深色模式自动适配。
 */
export function ensureInteractionStyles() {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.id = 'ix-styles';
  style.textContent = `
  /* 点按反馈 */
  .ix-pressable{transition:transform .12s ease,border-color .15s ease,background .15s ease}
  .ix-pressed{transform:scale(.982)!important}
  /* 搜索高亮 */
  mark.ix-hit{background:rgba(37,99,235,.22);color:inherit;border-radius:3px;padding:0 1px}
  /* 搜索清除按钮 */
  .ix-search-wrap{position:relative;display:block}
  .ix-search-wrap input{padding-right:42px!important}
  .ix-search-clear{position:absolute;right:8px;top:50%;transform:translateY(-50%);
    width:28px;height:28px;border:none;border-radius:999px;cursor:pointer;
    background:rgba(100,116,139,.18);color:var(--muted,#64748b);font-size:15px;line-height:1;
    display:none;align-items:center;justify-content:center}
  .ix-search-clear.show{display:flex}
  .ix-search-clear:active{transform:translateY(-50%) scale(.9)}
  /* 快捷菜单（长按/右键） */
  .ix-menu{position:fixed;z-index:70;min-width:188px;padding:6px;
    background:var(--surface,#fff);color:var(--text,#0f172a);
    border:1px solid var(--line,#dbe7fb);border-radius:16px;
    box-shadow:0 18px 44px rgba(10,22,40,.28);
    transform-origin:top left;animation:ix-menu-in .16s cubic-bezier(.2,.9,.3,1.2)}
  @keyframes ix-menu-in{from{opacity:0;transform:scale(.88) translateY(-4px)}}
  .ix-menu-item{display:flex;align-items:center;gap:10px;width:100%;padding:11px 13px;
    border:none;background:transparent;color:inherit;font-size:15px;text-align:left;
    border-radius:11px;cursor:pointer;font-family:inherit}
  .ix-menu-item:hover,.ix-menu-item:active{background:rgba(37,99,235,.1)}
  .ix-menu-item.danger{color:#dc2626}
  .ix-menu-item:disabled{opacity:.38;cursor:default}
  .ix-menu-item:disabled:hover{background:transparent}
  /* Toast（含撤销） */
  .ix-toast{position:fixed;left:50%;bottom:calc(96px + env(safe-area-inset-bottom));
    transform:translateX(-50%);z-index:80;display:flex;align-items:center;gap:14px;
    max-width:min(92vw,520px);padding:12px 18px;border-radius:999px;
    background:#0f2a5c;color:#fff;font-size:15px;box-shadow:0 12px 32px rgba(0,0,0,.3);
    animation:ix-toast-in .28s cubic-bezier(.2,.9,.3,1.15)}
  .ix-toast.leaving{transition:opacity .22s ease,transform .22s ease;
    opacity:0;transform:translateX(-50%) translateY(10px)}
  @keyframes ix-toast-in{from{opacity:0;transform:translateX(-50%) translateY(16px) scale(.96)}}
  .ix-toast-msg{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .ix-toast-action{border:none;background:transparent;color:#7dd3fc;font-size:15px;
    font-weight:700;cursor:pointer;padding:2px 2px;font-family:inherit;flex:none}
  .ix-toast-action:active{opacity:.6}
  /* 详情 sheet 拖拽把手 */
  .ix-sheet{overscroll-behavior:contain;will-change:transform}
  .ix-sheet-grabber{flex:none;height:26px;margin:-8px -4px -2px;display:flex;
    align-items:center;justify-content:center;cursor:grab;touch-action:none}
  .ix-sheet-grabber::before{content:'';width:44px;height:5px;border-radius:999px;
    background:rgba(100,116,139,.4)}
  .ix-sheet-grabber:active{cursor:grabbing}
  /* 拖拽入库高亮（与现有 .drop.over 叠加） */
  .ix-drop-over{outline:2px solid var(--blue,#2563eb);outline-offset:-2px;
    background:rgba(37,99,235,.12)!important;color:var(--blue,#2563eb)!important;
    transform:scale(1.012);transition:transform .15s ease,background .15s ease}
  /* 图谱节点信息卡 */
  .ix-graph-card{position:absolute;left:12px;right:12px;bottom:12px;z-index:5;
    display:flex;align-items:center;gap:12px;padding:13px 16px;border-radius:16px;
    background:color-mix(in srgb,var(--surface,#fff) 92%,transparent);
    backdrop-filter:blur(12px);border:1px solid var(--line,#dbe7fb);
    box-shadow:0 12px 32px rgba(10,22,40,.2);color:var(--text,#0f172a);
    animation:ix-card-in .24s cubic-bezier(.2,.9,.3,1.1)}
  @keyframes ix-card-in{from{opacity:0;transform:translateY(14px)}}
  .ix-graph-card-main{flex:1;min-width:0}
  .ix-graph-card-title{font-size:16px;font-weight:650;white-space:nowrap;
    overflow:hidden;text-overflow:ellipsis}
  .ix-graph-card-meta{font-size:13px;color:var(--muted,#64748b);margin-top:2px;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .ix-graph-card-open{flex:none;border:none;border-radius:11px;padding:9px 16px;
    background:linear-gradient(135deg,var(--deep,#1d4ed8),#3b82f6);color:#fff;
    font-size:14px;font-weight:600;cursor:pointer;font-family:inherit}
  .ix-graph-card-open:active{transform:scale(.96)}
  .ix-graph-card-close{flex:none;width:28px;height:28px;border:none;border-radius:999px;
    background:rgba(100,116,139,.16);color:var(--muted,#64748b);cursor:pointer;
    font-size:14px;line-height:1}
  @media (prefers-reduced-motion: reduce){
    .ix-menu,.ix-toast,.ix-graph-card{animation:none}
  }`;
  document.head.appendChild(style);
}

/* ---------------- 页面导航与转场 ---------------- */

/**
 * 页面导航状态机：三页切换 + 分类逐层推进 + 详情开关，方向感知。
 *
 * @param {object} opts
 * @param {string[]} [opts.views]      页签顺序，默认 ['categories','graph','add']
 * @param {string}   [opts.initial]    初始页，默认 'categories'
 * @param {Function} [opts.onNavigate] (state, {direction, action}) => void
 *                                     direction: 'forward'|'back'|'fade'
 *                                     action: 'tab'|'push'|'pop'|'detail'|'closeDetail'|'reset'
 * state 形状：{ view, path: string[], detailId: string|null, depth }
 *   path=[] 大类列表；[大类] 小分类；[大类, 小分类] skill 列表；
 *   detailId 非空时详情 sheet 打开（盖在列表上）。
 */
export function createPageNavigator({ views = ['categories', 'graph', 'add'], initial = 'categories', onNavigate } = {}) {
  const state = { view: initial, path: [], detailId: null };
  const listeners = new Set();
  if (onNavigate) listeners.add(onNavigate);

  const snapshot = () => ({
    view: state.view,
    path: [...state.path],
    detailId: state.detailId,
    depth: state.path.length + (state.detailId ? 1 : 0),
  });
  const emit = (direction, action) => {
    const s = snapshot();
    for (const fn of listeners) fn(s, { direction, action });
  };

  return {
    /** 当前状态快照（副本，改它不影响内部）。 */
    getState: snapshot,
    /** 订阅导航变化，返回取消订阅函数。 */
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    /**
     * 切页签。方向按页签顺序自动判断（往右 forward，往左 back）。
     * 点当前页签 = 回到该页顶层（清 path/detail，方向 back），
     * 符合 iOS 习惯；不想这样传 { resetIfSame:false }。
     */
    go(view, { resetIfSame = true } = {}) {
      if (view === state.view) {
        if (resetIfSame && (state.path.length || state.detailId)) {
          state.path = []; state.detailId = null;
          emit('back', 'reset');
        }
        return;
      }
      const direction = views.indexOf(view) >= views.indexOf(state.view) ? 'forward' : 'back';
      state.view = view;
      state.detailId = null; // 切页关详情；path 保留，切回分类还在原层级
      emit(direction, 'tab');
    },

    /** 分类往下钻一层：push(大类) -> push(小分类)。 */
    push(segment) {
      state.path.push(segment);
      emit('forward', 'push');
    },

    /** 直接跳到某个 path（图谱点分类节点时用），方向自动按深度判断。 */
    goToPath(path) {
      const direction = path.length >= state.path.length ? 'forward' : 'back';
      state.path = [...path];
      state.detailId = null;
      emit(direction, 'push');
    },

    /** 打开 skill 详情 sheet。 */
    openDetail(id) {
      state.detailId = id;
      emit('forward', 'detail');
    },

    /** 关闭详情 sheet（没开则无操作）。 */
    closeDetail() {
      if (!state.detailId) return;
      state.detailId = null;
      emit('back', 'closeDetail');
    },

    /**
     * 返回一层：先关详情，再退 path。已在顶层返回 false
     * （调用方据此决定要不要退出/什么都不做），成功返回 true。
     */
    back() {
      if (state.detailId) { this.closeDetail(); return true; }
      if (state.path.length) {
        state.path.pop();
        emit('back', 'pop');
        return true;
      }
      return false;
    },

    canGoBack: () => Boolean(state.detailId || state.path.length),
  };
}

/**
 * 页面浮入动画（方向感知）。render 后对 <main> 调用。
 * forward：从右滑入；back：从左滑入；fade：上浮淡入（切页签也可用）。
 * 用 Web Animations API，不留残留样式；系统开了减动效则跳过。
 */
export function animatePageIn(el, { direction = 'forward', duration = 260 } = {}) {
  if (!el || prefersReducedMotion()) return;
  const from = direction === 'forward'
    ? { transform: 'translateX(34px)', opacity: 0 }
    : direction === 'back'
      ? { transform: 'translateX(-34px)', opacity: 0 }
      : { transform: 'translateY(12px)', opacity: 0 };
  el.animate([from, { transform: 'none', opacity: 1 }],
    { duration, easing: 'cubic-bezier(.22,.9,.3,1)' });
}

/**
 * 列表项依次浮入（stagger）。render 后调用：
 * staggerIn(app, '.row, .card, .panel')
 * 只动前 14 项，后面的直接显示，避免长列表等太久。
 */
export function staggerIn(container, selector, { step = 34, duration = 320, max = 14 } = {}) {
  if (!container || prefersReducedMotion()) return;
  container.querySelectorAll(selector).forEach((el, i) => {
    if (i >= max) return;
    el.animate(
      [{ transform: 'translateY(14px)', opacity: 0 }, { transform: 'none', opacity: 1 }],
      { duration, delay: i * step, easing: 'cubic-bezier(.22,.9,.3,1)', fill: 'backwards' });
  });
}

/**
 * 委托绑定底部页签：点 [data-view] -> navigator.go(view)。
 * 在 #app 上绑一次即可，整页重渲染不失效。返回 destroy()。
 * navigator 也可以传函数 (view) => void。
 */
export function bindTabNav(root, navigator, { selector = '[data-view]' } = {}) {
  const ac = new AbortController();
  root.addEventListener('click', e => {
    const btn = e.target.closest(selector);
    if (!btn || !root.contains(btn)) return;
    haptic(6);
    if (typeof navigator === 'function') navigator(btn.dataset.view);
    else navigator.go(btn.dataset.view);
  }, { signal: ac.signal });
  return () => ac.abort();
}

/**
 * 委托绑定分类钻取：[data-cat] / [data-sub] / [data-detail] / #backBtn。
 * 在 #app 上绑一次。回调都可选。返回 destroy()。
 * 注意：与 bindItemMenu 共存时，长按弹菜单后那次 click 已被菜单层吞掉，
 * 不会误触 onDetail。
 */
export function bindDrillDown(root, { onCategory, onSub, onDetail, onBack } = {}) {
  const ac = new AbortController();
  root.addEventListener('click', e => {
    const back = e.target.closest('#backBtn');
    if (back && root.contains(back)) { onBack?.(); return; }
    const detail = e.target.closest('[data-detail]');
    if (detail && root.contains(detail)) { onDetail?.(detail.dataset.detail, detail); return; }
    const sub = e.target.closest('[data-sub]');
    if (sub && root.contains(sub)) { onSub?.(sub.dataset.sub, sub); return; }
    const cat = e.target.closest('[data-cat]');
    if (cat && root.contains(cat)) { onCategory?.(cat.dataset.cat, cat); }
  }, { signal: ac.signal });
  return () => ac.abort();
}

/**
 * 左边缘右滑返回（移动端手势）。绑在分类页 <main> 上：
 * bindEdgeSwipeBack(mainEl, { onBack: () => nav.back() })
 * 跟手平移，滑过阈值触发 onBack，否则弹回。图谱页别绑（和画布平移冲突）。
 * 返回 destroy()。
 */
export function bindEdgeSwipeBack(el, { onBack, edgeWidth = 26, threshold = 72 } = {}) {
  if (!el || !onBack) return () => {};
  const ac = new AbortController();
  let start = null;
  el.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || e.clientX > edgeWidth) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
  }, { signal: ac.signal });
  el.addEventListener('pointermove', e => {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (Math.abs(dy) > Math.abs(dx) + 8) { start = null; el.style.transform = ''; return; }
    if (dx > 0) el.style.transform = `translateX(${dx * 0.55}px)`;
  }, { signal: ac.signal });
  const finish = e => {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x;
    start = null;
    el.style.transition = 'transform .22s ease';
    el.style.transform = '';
    setTimeout(() => { el.style.transition = ''; }, 240);
    if (dx > threshold) onBack();
  };
  el.addEventListener('pointerup', finish, { signal: ac.signal });
  el.addEventListener('pointercancel', finish, { signal: ac.signal });
  return () => ac.abort();
}

/* ---------------- 列表操作：点按反馈 / 快捷菜单 / 撤销 ---------------- */

/**
 * 点按反馈：委托给 root 内匹配 selector 的元素加按压缩放。
 * bindPressFeedback(app, '.row, .card, .navitem, .primary, .ghost')
 * 在 #app 绑一次即可。返回 destroy()。
 */
export function bindPressFeedback(root, selector = '.row, .card, .navitem') {
  ensureInteractionStyles();
  const ac = new AbortController();
  let pressed = null;
  const release = () => { pressed?.classList.remove('ix-pressed'); pressed = null; };
  root.addEventListener('pointerdown', e => {
    const el = e.target.closest(selector);
    if (!el || !root.contains(el)) return;
    el.classList.add('ix-pressable', 'ix-pressed');
    pressed = el;
  }, { signal: ac.signal });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) {
    root.addEventListener(ev, release, { signal: ac.signal });
  }
  return () => { release(); ac.abort(); };
}

let openMenuEl = null;

/** 关闭当前快捷菜单（没有则无操作）。 */
export function closeContextMenu() {
  openMenuEl?.remove();
  openMenuEl = null;
}

/**
 * 在 (x, y) 处弹出快捷菜单（视口坐标，自动防溢出）。
 * items: [{ id, label, danger?, disabled? }]
 * onSelect(id) 点选回调；点空白/Esc/滚动自动关闭。
 */
export function showContextMenu({ x, y, items, onSelect }) {
  ensureInteractionStyles();
  closeContextMenu();
  const menu = document.createElement('div');
  menu.className = 'ix-menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = items.map(it =>
    `<button class="ix-menu-item${it.danger ? ' danger' : ''}" data-id="${escapeHTML(it.id)}"
       ${it.disabled ? 'disabled' : ''} role="menuitem">${escapeHTML(it.label)}</button>`).join('');
  document.body.appendChild(menu);
  openMenuEl = menu;

  // 定位：默认在触点右下，贴边时翻到左/上
  const r = menu.getBoundingClientRect();
  const left = Math.max(10, Math.min(x, innerWidth - r.width - 10));
  const top = Math.max(10, Math.min(y, innerHeight - r.height - 10));
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  if (left < x - 4) menu.style.transformOrigin = 'top right';

  const ac = new AbortController();
  const close = () => { ac.abort(); closeContextMenu(); };
  menu.addEventListener('click', e => {
    const btn = e.target.closest('[data-id]');
    if (!btn || btn.disabled) return;
    const id = btn.dataset.id;
    close();
    onSelect?.(id);
  }, { signal: ac.signal });
  // 延一帧再绑外部关闭，避免触发菜单的那次 pointerup 把它关掉
  requestAnimationFrame(() => {
    document.addEventListener('pointerdown', e => {
      if (!menu.contains(e.target)) close();
    }, { signal: ac.signal, capture: true });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
    }, { signal: ac.signal, capture: true });
    addEventListener('resize', close, { signal: ac.signal });
    addEventListener('scroll', close, { signal: ac.signal, capture: true, passive: true });
  });
  return close;
}

/** skill 卡片的默认菜单项：复制安装命令（没有则禁用）/ 改分类 / 删除。
 *  'change-category' 配合 showCategoryPicker 一键改分类。 */
export function skillContextItems(skill) {
  return [
    { id: 'copy-install', label: '复制安装命令', disabled: !skill?.install_cmd },
    { id: 'change-category', label: '改分类…' },
    { id: 'copy-name', label: '复制名字' },
    { id: 'delete', label: '删除这件', danger: true },
  ];
}

/**
 * 长按 / 右键快捷菜单（委托绑定，#app 上绑一次）。
 *
 * bindItemMenu(app, {
 *   selector: '[data-detail]',
 *   getItems: el => skillContextItems(findSkill(el)),
 *   onAction: (actionId, el) => { ... },
 *   longPressMs: 480,
 * })
 * 长按触发后会吞掉紧随的那次 click，不会误开详情。返回 destroy()。
 */
export function bindItemMenu(root, { selector = '[data-detail]', getItems, onAction, longPressMs = 480 } = {}) {
  ensureInteractionStyles();
  const ac = new AbortController();
  let timer = null, startPos = null, suppressClickUntil = 0;

  const openFor = (el, x, y) => {
    const items = getItems ? getItems(el) : skillContextItems(null);
    if (!items?.length) return;
    haptic(12);
    suppressClickUntil = Date.now() + 700;
    showContextMenu({ x, y, items, onSelect: id => onAction?.(id, el) });
  };
  const cancelTimer = () => { clearTimeout(timer); timer = null; };

  root.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = e.target.closest(selector);
    if (!el || !root.contains(el)) return;
    startPos = { x: e.clientX, y: e.clientY };
    cancelTimer();
    timer = setTimeout(() => openFor(el, startPos.x, startPos.y), longPressMs);
  }, { signal: ac.signal });
  root.addEventListener('pointermove', e => {
    if (timer && startPos &&
        Math.hypot(e.clientX - startPos.x, e.clientY - startPos.y) > 10) cancelTimer();
  }, { signal: ac.signal });
  for (const ev of ['pointerup', 'pointercancel']) {
    root.addEventListener(ev, cancelTimer, { signal: ac.signal });
  }
  root.addEventListener('contextmenu', e => {
    const el = e.target.closest(selector);
    if (!el || !root.contains(el)) return;
    e.preventDefault();
    cancelTimer();
    openFor(el, e.clientX, e.clientY);
  }, { signal: ac.signal });
  // 吞掉长按后松手触发的 click（菜单内部的 click 不吞）
  root.addEventListener('click', e => {
    if (Date.now() < suppressClickUntil && !e.target.closest('.ix-menu')) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickUntil = 0;
    }
  }, { signal: ac.signal, capture: true });

  return () => { cancelTimer(); ac.abort(); };
}

let currentToast = null;

/**
 * Toast 提示条（可带一个操作按钮）。同时只显示一条，新的顶掉旧的。
 *
 * showToast('已复制安装命令')
 * showToast('已删除「xxx」', { actionLabel: '撤销', onAction: restore, duration: 5000 })
 *
 * onExpire：超时自动消失时回调（点了操作按钮或手动 dismiss 不回调）——
 * 删除撤销场景用它来延后真正删云端。返回 { dismiss() }。
 */
export function showToast(message, { actionLabel, onAction, duration = 3200, onExpire } = {}) {
  ensureInteractionStyles();
  currentToast?.dismiss(true);

  const el = document.createElement('div');
  el.className = 'ix-toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="ix-toast-msg">${escapeHTML(message)}</span>` +
    (actionLabel ? `<button class="ix-toast-action">${escapeHTML(actionLabel)}</button>` : '');
  document.body.appendChild(el);

  let timer = null, done = false;
  const dismiss = (instant = false) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (currentToast?.el === el) currentToast = null;
    if (instant || prefersReducedMotion()) { el.remove(); return; }
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 240);
  };
  el.querySelector('.ix-toast-action')?.addEventListener('click', () => {
    dismiss();
    onAction?.();
  });
  timer = setTimeout(() => { dismiss(); onExpire?.(); }, duration);
  currentToast = { el, dismiss };
  return { dismiss: () => dismiss() };
}

/**
 * 删除 + 撤销一条龙：
 *
 * deleteWithUndo({
 *   message: `已删除「${skill.name}」`,
 *   onDelete: () => { skills = skills.filter(...); save(); render(); },
 *   onUndo:   () => { skills.splice(index, 0, skill); save(); render(); },
 *   onCommit: () => deleteCloud(skill.id, user?.id), // 撤销窗口过后才真删云端
 * })
 */
export function deleteWithUndo({ message = '已删除', onDelete, onUndo, onCommit, duration = 5000 }) {
  onDelete?.();
  let undone = false;
  return showToast(message, {
    actionLabel: '撤销',
    duration,
    onAction: () => { undone = true; onUndo?.(); },
    onExpire: () => { if (!undone) onCommit?.(); },
  });
}

/* ---------------- 搜索：即时过滤 / 高亮 / 清除 ---------------- */

/**
 * 绑定搜索框：输入即回调（默认无防抖，本地数据够快）、
 * 自动加清除按钮（×）、Esc 先清空再失焦。
 *
 * const search = bindSearch(inputEl, { onQuery: q => renderResults(q) });
 * search.clear(); search.destroy();
 * 每次 render 后元素是新的，重新绑即可（旧元素随 innerHTML 一起没了）。
 */
export function bindSearch(input, { onQuery, delay = 0, onSubmit } = {}) {
  ensureInteractionStyles();
  const ac = new AbortController();

  // 包一层相对定位容器放清除按钮
  let wrap = input.parentElement;
  let createdWrap = false;
  if (!wrap.classList.contains('ix-search-wrap')) {
    wrap = document.createElement('span');
    wrap.className = 'ix-search-wrap';
    input.parentElement.insertBefore(wrap, input);
    wrap.appendChild(input);
    createdWrap = true;
  }
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'ix-search-clear';
  clearBtn.setAttribute('aria-label', '清除搜索');
  clearBtn.textContent = '×';
  wrap.appendChild(clearBtn);

  let timer = null;
  const emit = () => onQuery?.(input.value.trim());
  const syncBtn = () => clearBtn.classList.toggle('show', Boolean(input.value));

  input.addEventListener('input', () => {
    syncBtn();
    if (delay > 0) { clearTimeout(timer); timer = setTimeout(emit, delay); }
    else emit();
  }, { signal: ac.signal });
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (input.value) { input.value = ''; syncBtn(); emit(); }
      else input.blur();
    } else if (e.key === 'Enter' && onSubmit) {
      // 搜索直达：回车打开第一个结果（由调用方决定）
      e.preventDefault();
      onSubmit(input.value.trim());
    }
  }, { signal: ac.signal });
  clearBtn.addEventListener('click', () => {
    input.value = '';
    syncBtn();
    emit();
    input.focus();
  }, { signal: ac.signal });
  syncBtn();

  return {
    clear() { input.value = ''; syncBtn(); emit(); },
    focus() { input.focus(); input.select(); },
    destroy() {
      ac.abort();
      clearTimeout(timer);
      clearBtn.remove();
      if (createdWrap && wrap.parentElement) {
        wrap.parentElement.insertBefore(input, wrap);
        wrap.remove();
      }
    },
  };
}

/**
 * 关键词过滤：query 按空格拆词，全部命中才算（AND），大小写不敏感。
 * getText(item) 返回要搜的文本；不传则默认拼 skill 的
 * name/description/tags/category/subcategory/type。
 */
export function filterByQuery(items, query, getText) {
  const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [...items];
  const textOf = getText || (s =>
    [s.name, s.description, (s.tags || []).join(' '), s.category, s.subcategory, s.type]
      .filter(Boolean).join(' '));
  return items.filter(item => {
    const hay = textOf(item).toLowerCase();
    return tokens.every(t => hay.includes(t));
  });
}

/**
 * 命中高亮：返回可直接塞进 innerHTML 的字符串，
 * 命中部分包 <mark class="ix-hit">，其余已转义。
 * 例：`<div class="card-name">${highlightHTML(s.name, q)}</div>`
 * 多词查询每个词都高亮。
 */
export function highlightHTML(text, query) {
  const raw = String(text ?? '');
  const tokens = String(query || '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return escapeHTML(raw);
  const pattern = tokens
    .sort((a, b) => b.length - a.length)
    .map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const re = new RegExp(`(${pattern})`, 'gi');
  const tokenSet = new Set(tokens.map(t => t.toLowerCase()));
  return raw.split(re).map(part =>
    tokenSet.has(part.toLowerCase())
      ? `<mark class="ix-hit">${escapeHTML(part)}</mark>`
      : escapeHTML(part)).join('');
}

/* ---------------- 详情 Sheet：上滑打开 / 下拉跟手关闭 ---------------- */

/**
 * Sheet 入场动画：遮罩淡入 + 面板上滑。
 * （会关掉 style.css 里 .sheet 自带的 up 动画，避免叠两次。）
 */
export function animateSheetIn(wrap, sheet) {
  if (!wrap || !sheet || prefersReducedMotion()) return;
  sheet.style.animation = 'none';
  wrap.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  sheet.animate(
    [{ transform: 'translateY(64px)', opacity: .7 }, { transform: 'none', opacity: 1 }],
    { duration: 300, easing: 'cubic-bezier(.22,.9,.3,1)' });
}

/** Sheet 出场动画，播完回调 onDone（通常在里面真正移除/改状态）。 */
export function animateSheetOut(wrap, sheet, onDone) {
  if (!wrap || !sheet || prefersReducedMotion()) { onDone?.(); return; }
  sheet.style.transition = 'transform .24s cubic-bezier(.4,0,.8,.4)';
  sheet.style.transform = 'translateY(105%)';
  wrap.style.transition = 'opacity .24s ease';
  wrap.style.opacity = '0';
  setTimeout(() => onDone?.(), 240);
}

/**
 * 绑定详情 sheet 的关闭手势：
 * - 拖顶部小横条（自动添加）或标题区下拉，跟手移动，遮罩同步变淡；
 *   拉过 110px 或快速下甩松手即关闭，否则弹回。
 * - 鼠标可在内容滚到顶时从任意处下拉。
 * - 点遮罩空白、按 Esc 关闭（Esc 在捕获阶段拦截，不会再触发全局返回）。
 *
 * bindSheet(wrapEl, sheetEl, { onClose: () => nav.closeDetail() })
 * onClose 在出场动画播完后调用。返回 destroy()。
 */
const sheetStack = []; // 已打开的 sheet 栈，Esc 只关最上层（支持叠加）

export function bindSheet(wrap, sheet, { onClose, threshold = 110 } = {}) {
  ensureInteractionStyles();
  const ac = new AbortController();
  sheetStack.push(wrap);
  const unregister = () => {
    const i = sheetStack.indexOf(wrap);
    if (i >= 0) sheetStack.splice(i, 1);
  };
  sheet.classList.add('ix-sheet');
  if (!sheet.querySelector('.ix-sheet-grabber')) {
    const grabber = document.createElement('div');
    grabber.className = 'ix-sheet-grabber';
    sheet.prepend(grabber);
  }
  animateSheetIn(wrap, sheet);

  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    animateSheetOut(wrap, sheet, () => { unregister(); ac.abort(); onClose?.(); });
  };

  // 点空白关闭
  wrap.addEventListener('pointerdown', e => {
    if (e.target === wrap) close();
  }, { signal: ac.signal });
  // Esc 关闭（捕获阶段，优先于全局键盘处理；叠加时只关最上层）
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && sheetStack[sheetStack.length - 1] === wrap) {
      e.preventDefault(); e.stopPropagation(); close();
    }
  }, { signal: ac.signal, capture: true });

  // 下拉跟手
  let drag = null;
  sheet.addEventListener('pointerdown', e => {
    if (closing) return;
    const onGrabber = e.target.closest('.ix-sheet-grabber');
    const interactive = e.target.closest('button, a, input, textarea, select, pre');
    const rect = sheet.getBoundingClientRect();
    const inHeaderZone = e.clientY - rect.top < 72;
    const canDrag = onGrabber ||
      (!interactive && sheet.scrollTop <= 0 && (inHeaderZone || e.pointerType === 'mouse'));
    if (!canDrag) return;
    drag = { id: e.pointerId, startY: e.clientY, dy: 0, lastY: e.clientY, lastT: performance.now(), vy: 0 };
    sheet.style.transition = 'none';
  }, { signal: ac.signal });

  sheet.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const now = performance.now();
    drag.vy = (e.clientY - drag.lastY) / Math.max(now - drag.lastT, 1); // px/ms
    drag.lastY = e.clientY;
    drag.lastT = now;
    drag.dy = Math.max(0, e.clientY - drag.startY);
    if (drag.dy > 4) {
      try { sheet.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
      sheet.style.transform = `translateY(${drag.dy}px)`;
      const alpha = Math.max(0.08, 0.45 * (1 - drag.dy / (rectHeight(sheet) * 0.9)));
      wrap.style.background = `rgba(10,22,40,${alpha})`;
    }
  }, { signal: ac.signal });

  const endDrag = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const { dy, vy } = drag;
    drag = null;
    wrap.style.background = '';
    if (dy > threshold || (dy > 36 && vy > 0.55)) {
      close();
    } else {
      sheet.style.transition = 'transform .28s cubic-bezier(.22,.9,.3,1.15)';
      sheet.style.transform = '';
      setTimeout(() => { sheet.style.transition = ''; }, 300);
    }
  };
  sheet.addEventListener('pointerup', endDrag, { signal: ac.signal });
  sheet.addEventListener('pointercancel', endDrag, { signal: ac.signal });

  return () => { unregister(); ac.abort(); };
}
const rectHeight = el => el.getBoundingClientRect().height || 400;

/* ---------------- 图谱：Obsidian 式关系网 ---------------- */

/**
 * 创建力导向关系图（canvas 自绘，无库）。
 *
 * const graph = createGraph(canvas, {
 *   nodes: [{ id, label, kind: 'category'|'skill', count, meta? }],
 *   edges: [{ source, target }],            // source/target 是 node id
 *   onNodeTap:  node => {},                  // 单击：已自动居中+弹信息卡
 *   onNodeOpen: node => {},                  // 双击/双击信息卡按钮：开详情
 *   onBackgroundTap: () => {},
 * });
 * graph.setData(nodes, edges);   // 数据变了刷新（保留已有节点位置）
 * graph.focusNode(id);           // 程序化居中选中
 * graph.resetView();             // 回到全景
 * graph.destroy();               // 离开图谱页时务必调用
 *
 * 交互：拖节点、拖空白平移（带惯性）、滚轮以光标为中心缩放、
 * 双指捏合缩放、单击节点平滑居中并在底部弹信息卡（分类显示件数，
 * skill 显示 meta 或「Skill」）、双击节点或点信息卡按钮触发 onNodeOpen。
 * 节点半径：分类随 count 变大；skill 固定小圆。缩放很小时只显示
 * 分类标签，选中/悬停节点及其邻居高亮。
 * 信息卡挂在 canvas 的父元素里（会自动给父元素加 position:relative）。
 */
export function createGraph(canvas, options = {}) {
  ensureInteractionStyles();
  const ctx = canvas.getContext('2d');
  const ac = new AbortController();
  const signal = ac.signal;
  canvas.style.touchAction = 'none';
  canvas.style.cursor = 'grab';
  const parent = canvas.parentElement;
  if (parent && getComputedStyle(parent).position === 'static') {
    parent.style.position = 'relative';
  }

  // 信息卡
  const card = document.createElement('div');
  card.className = 'ix-graph-card';
  card.style.display = 'none';
  card.innerHTML = `
    <div class="ix-graph-card-main">
      <div class="ix-graph-card-title"></div>
      <div class="ix-graph-card-meta"></div>
    </div>
    <button class="ix-graph-card-copy">复制</button><button class="ix-graph-card-open"></button>
    <button class="ix-graph-card-close" aria-label="关闭">×</button>`;
  parent?.appendChild(card);
  const cardTitle = card.querySelector('.ix-graph-card-title');
  const cardMeta = card.querySelector('.ix-graph-card-meta');
  const cardOpen = card.querySelector('.ix-graph-card-open');

  // 状态
  let nodes = [], edges = [], byId = new Map();
  let W = 300, H = 300, dpr = 1;
  const view = { scale: 1, ox: 0, oy: 0 };   // 世界坐标原点在画布中心
  let alpha = 1;                              // 力导向热度，冷却后停算
  let selectedId = null, hoverId = null;
  let searchIds = null, searchMatches = [], searchCursor = -1; // 搜索高亮
  let rafId = null, tween = null, inertia = null;
  let colors = readColors();

  function readColors() {
    const cs = getComputedStyle(document.body);
    const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
    return {
      deep: v('--deep', '#1d4ed8'), blue: v('--blue', '#2563eb'),
      text: v('--text', '#0f172a'), muted: v('--muted', '#64748b'),
    };
  }
  const darkMQ = matchMedia('(prefers-color-scheme: dark)');
  darkMQ.addEventListener?.('change', () => { colors = readColors(); schedule(); }, { signal });
  new MutationObserver(()=>{colors=readColors();schedule();}).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});

  const radiusOf = n => n.kind === 'category'
    ? 10 + Math.min(9, Math.sqrt(n.count || 1) * 2.2)
    : 6;
  const toWorld = (sx, sy) => ({
    x: (sx - W / 2 - view.ox) / view.scale,
    y: (sy - H / 2 - view.oy) / view.scale,
  });
  const eventPos = e => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  function hitNode(sx, sy) {
    const p = toWorld(sx, sy);
    let best = null, bestD = Infinity;
    for (const n of nodes) {
      const d = Math.hypot(n.x - p.x, n.y - p.y);
      const reach = Math.max(radiusOf(n) + 8, 18 / view.scale);
      if (d < reach && d < bestD) { best = n; bestD = d; }
    }
    return best;
  }
  const neighborsOf = id => {
    const set = new Set([id]);
    for (const e of edges) {
      if (e.source === id) set.add(e.target);
      if (e.target === id) set.add(e.source);
    }
    return set;
  };

  /* ---- 数据 ---- */
  function setData(newNodes = [], newEdges = []) {
    const old = byId;
    const cats = newNodes.filter(n => normalizeKind(n) === 'category');
    const catIndex = new Map(cats.map((c, i) => [c.id, i]));
    // skill 的父分类（第一条连到分类的边）
    const parentOf = new Map();
    for (const e of newEdges) {
      const s = newNodes.find(n => n.id === e.source);
      const t = newNodes.find(n => n.id === e.target);
      if (s && t && normalizeKind(s) === 'category') parentOf.set(t.id, s.id);
      if (s && t && normalizeKind(t) === 'category') parentOf.set(s.id, t.id);
    }
    const ringR = Math.max(90, Math.min(W, H) * 0.27);
    const siblingCount = new Map();
    nodes = newNodes.map((n, i) => {
      const kind = normalizeKind(n);
      const prev = old.get(n.id);
      let x, y;
      if (prev) { x = prev.x; y = prev.y; }
      else if (kind === 'category') {
        const a = (catIndex.get(n.id) / Math.max(cats.length, 1)) * Math.PI * 2 - Math.PI / 2;
        x = Math.cos(a) * ringR; y = Math.sin(a) * ringR;
      } else {
        const pid = parentOf.get(n.id);
        const pi = pid != null ? catIndex.get(pid) : null;
        const k = siblingCount.get(pid) || 0;
        siblingCount.set(pid, k + 1);
        if (pi != null) {
          const a = (pi / Math.max(cats.length, 1)) * Math.PI * 2 - Math.PI / 2
            + (k % 7 - 3) * 0.32;
          const r = ringR + 78 + Math.floor(k / 7) * 52;
          x = Math.cos(a) * r; y = Math.sin(a) * r;
        } else {
          const a = i * 2.39996; // 黄金角散布
          x = Math.cos(a) * ringR * 1.5; y = Math.sin(a) * ringR * 1.5;
        }
      }
      return { ...n, kind, x, y, vx: prev?.vx || 0, vy: prev?.vy || 0, fx: null, fy: null };
    });
    byId = new Map(nodes.map(n => [n.id, n]));
    edges = newEdges.filter(e => byId.has(e.source) && byId.has(e.target));
    if (selectedId && !byId.has(selectedId)) hideCard();
    alpha = Math.max(alpha, 0.55);
    schedule();
  }
  const normalizeKind = n => (n.kind === 'category' || n.kind === 'cat') ? 'category' : 'skill';

  /* ---- 物理 ---- */
  function stepPhysics() {
    // 节点间斥力（个人仓库规模 O(n²) 足够）
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = a.x - b.x, dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { dx = Math.random() - .5; dy = Math.random() - .5; d2 = 1; }
        if (d2 > 420 * 420) continue;
        const f = (a.kind === 'category' || b.kind === 'category' ? 5200 : 3200) / d2;
        const d = Math.sqrt(d2);
        const fx = dx / d * f, fy = dy / d * f;
        a.vx += fx; a.vy += fy; b.vx -= fx; b.vy -= fy;
      }
    }
    // 碰撞分离：保证最小间距，节点不重叠
    for (let i=0;i<nodes.length;i++) for(let j=i+1;j<nodes.length;j++){
      const a=nodes[i],b=nodes[j]; let dx=b.x-a.x,dy=b.y-a.y; let d=Math.hypot(dx,dy)||.01;
      const min=radiusOf(a)+radiusOf(b)+34;
      if(d<min){const push=(min-d)/2; dx/=d; dy/=d; if(!a.fx){a.x-=dx*push;a.y-=dy*push;} if(!b.fx){b.x+=dx*push;b.y+=dy*push;}}
    }
    // 边弹簧
    for (const e of edges) {
      const a = byId.get(e.source), b = byId.get(e.target);
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const rest = a.kind === 'category' || b.kind === 'category' ? 118 : 84;
      const f = (d - rest) * 0.012;
      const fx = dx / d * f, fy = dy / d * f;
      a.vx += fx; a.vy += fy; b.vx -= fx; b.vy -= fy;
    }
    for (const n of nodes) {
      n.vx += -n.x * 0.0016;   // 向中心轻拉，防止飘走
      n.vy += -n.y * 0.0016;
      if (n.fx != null) { n.x = n.fx; n.y = n.fy; n.vx = 0; n.vy = 0; continue; }
      n.x += n.vx *= 0.84;
      n.y += n.vy *= 0.84;
    }
    alpha *= 0.985;
  }

  /* ---- 绘制 ---- */
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.translate(W / 2 + view.ox, H / 2 + view.oy);
    ctx.scale(view.scale, view.scale);

    const focusId = selectedId || hoverId;
    const lit = focusId ? neighborsOf(focusId) : null;

    ctx.lineWidth = 1 / view.scale;
    for (const e of edges) {
      const a = byId.get(e.source), b = byId.get(e.target);
      const active = lit && lit.has(e.source) && lit.has(e.target) &&
        (e.source === focusId || e.target === focusId);
      ctx.strokeStyle = active ? 'rgba(37,99,235,.75)'
        : (lit || searchIds) ? 'rgba(37,99,235,.08)' : 'rgba(37,99,235,.26)';
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }

    const drawnLabels=[];
    for (const n of [...nodes].sort((a,b)=>(b.kind==='category')-(a.kind==='category'))) {
      const r = radiusOf(n);
      const dim = (lit && !lit.has(n.id)) || (searchIds && !searchIds.has(n.id));
      ctx.globalAlpha = dim ? 0.28 : 1;
      if (searchIds?.has(n.id)) {          // 搜索命中光圈
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(245,158,11,.85)';
        ctx.lineWidth = 2 / view.scale;
        ctx.stroke();
      }
      if (n.id === selectedId) {           // 选中光圈
        ctx.beginPath();
        ctx.arc(n.x, n.y, r + 6, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(37,99,235,.55)';
        ctx.lineWidth = 2 / view.scale;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      ctx.fillStyle = n.kind === 'category' ? colors.deep : '#60a5fa';
      ctx.fill();
      if (n.kind === 'category' && n.count != null) {
        ctx.fillStyle = '#fff';
        ctx.font = `700 ${Math.max(9, r * 0.72)}px system-ui, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(n.count), n.x, n.y + 0.5);
      }
      // 标签：分类常显；skill 缩太小时隐藏（选中/邻居除外）
      const showLabel = n.kind === 'category' || view.scale > 1.15 ||
        (lit && lit.has(n.id)) || searchIds?.has(n.id) || nodes.length<=14;
      if (showLabel) {
        const label = n.label.length > 16 ? n.label.slice(0, 15) + '…' : n.label;
        ctx.font = `${n.kind === 'category' ? '600 ' : ''}12px system-ui, "PingFang SC", sans-serif`;
        const w=ctx.measureText(label).width, rect={x:n.x-w/2,y:n.y-r-19,w,h:14};
        const clash=drawnLabels.some(o=>rect.x<o.x+o.w&&rect.x+rect.w>o.x&&rect.y<o.y+o.h&&rect.y+rect.h>o.y);
        if(!clash||n.id===selectedId||n.id===hoverId){drawnLabels.push(rect);
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        ctx.fillStyle = colors.text;
        ctx.fillText(label, n.x, n.y - r - 5);}
      }
      ctx.globalAlpha = 1;
    }
  }

  /* ---- 动画主循环（按需跑，静止时停） ---- */
  function schedule() {
    if (rafId == null) rafId = requestAnimationFrame(frame);
  }
  function frame(now) {
    rafId = null;
    let busy = false;
    if (tween) {
      const t = Math.min(1, (now - tween.start) / tween.duration);
      const k = 1 - Math.pow(1 - t, 3); // easeOutCubic
      view.ox = tween.fromOx + (tween.toOx - tween.fromOx) * k;
      view.oy = tween.fromOy + (tween.toOy - tween.fromOy) * k;
      view.scale = tween.fromScale + (tween.toScale - tween.fromScale) * k;
      if (t >= 1) tween = null; else busy = true;
    }
    if (inertia) {
      view.ox += inertia.vx; view.oy += inertia.vy;
      inertia.vx *= 0.94; inertia.vy *= 0.94;
      if (Math.hypot(inertia.vx, inertia.vy) < 0.06) inertia = null; else busy = true;
    }
    if (alpha > 0.012 || dragNode) { stepPhysics(); busy = true; }
    draw();
    if (busy) schedule();
  }
  function tweenView(toOx, toOy, toScale, duration = 460) {
    if (prefersReducedMotion()) {
      view.ox = toOx; view.oy = toOy; view.scale = toScale;
      schedule();
      return;
    }
    tween = {
      fromOx: view.ox, fromOy: view.oy, fromScale: view.scale,
      toOx, toOy, toScale, start: performance.now(), duration,
    };
    schedule();
  }

  /* ---- 信息卡 ---- */
  function showCard(node) {
    cardTitle.textContent = node.label;
    cardMeta.textContent = node.description || node.meta ||
      (node.kind === 'category' ? `分类 · ${node.count ?? 0} 件 Skill` : 'Skill');
    cardOpen.textContent = node.kind === 'category' ? '进入分类' : '看详情';
    card.style.display = 'flex';
    // 重播入场动画
    card.style.animation = 'none';
    void card.offsetWidth;
    card.style.animation = '';
  }
  function hideCard() {
    selectedId = null;
    card.style.display = 'none';
    schedule();
  }
  card.querySelector('.ix-graph-card-copy').addEventListener('click', async () => {
    const n=byId.get(selectedId); if(n) { await copyText(n.copyText||n.label); showToast('已复制'); }
  }, { signal });
  cardOpen.addEventListener('click', () => {
    const n = byId.get(selectedId);
    if (n) options.onNodeOpen?.(publicNode(n));
  }, { signal });
  card.querySelector('.ix-graph-card-close')
    .addEventListener('click', hideCard, { signal });

  const publicNode = n => ({ id: n.id, label: n.label, kind: n.kind, count: n.count, meta: n.meta });

  function focusNode(id, { open = false } = {}) {
    const n = byId.get(id);
    if (!n) return;
    selectedId = id;
    const targetScale = Math.max(view.scale, n.kind === 'category' ? 1 : 1.15);
    tweenView(-n.x * targetScale, -n.y * targetScale, targetScale);
    showCard(n);
    if (open) options.onNodeOpen?.(publicNode(n));
  }

  /* ---- 指针交互：拖节点 / 平移惯性 / 捏合 / 点选 / 双击 ---- */
  const pointers = new Map();
  let dragNode = null, dragOffset = null;
  let panLast = null, panVelocity = { x: 0, y: 0, t: 0 };
  let pinch = null;
  let downInfo = null, lastDown = { time: 0, id: null };

  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    const p = eventPos(e);
    pointers.set(e.pointerId, p);
    tween = null; inertia = null;
    if (pointers.size === 2) {
      // 进入捏合：放弃拖节点/平移
      if (dragNode) { dragNode.fx = dragNode.fy = null; dragNode = null; }
      panLast = null;
      const [a, b] = [...pointers.values()];
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      downInfo = null;
      return;
    }
    const hit = hitNode(p.x, p.y);
    downInfo = { x: p.x, y: p.y, time: performance.now(), nodeId: hit?.id ?? null, moved: false };
    if (hit) {
      dragNode = hit;
      const w = toWorld(p.x, p.y);
      dragOffset = { x: hit.x - w.x, y: hit.y - w.y };
      hit.fx = hit.x; hit.fy = hit.y;
      alpha = Math.max(alpha, 0.3);
    } else {
      panLast = p;
      panVelocity = { x: 0, y: 0, t: performance.now() };
      canvas.style.cursor = 'grabbing';
    }
    schedule();
  }, { signal });

  canvas.addEventListener('pointermove', e => {
    const p = eventPos(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);

    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      zoomAt(mid.x, mid.y, dist / Math.max(pinch.dist, 1));
      view.ox += mid.x - pinch.mid.x;
      view.oy += mid.y - pinch.mid.y;
      pinch = { dist, mid };
      schedule();
      return;
    }
    if (downInfo && Math.hypot(p.x - downInfo.x, p.y - downInfo.y) > 6) downInfo.moved = true;

    if (dragNode) {
      const w = toWorld(p.x, p.y);
      dragNode.fx = w.x + dragOffset.x;
      dragNode.fy = w.y + dragOffset.y;
      alpha = Math.max(alpha, 0.22);
      schedule();
    } else if (panLast) {
      const now = performance.now();
      const dt = Math.max(now - panVelocity.t, 1);
      panVelocity = { x: (p.x - panLast.x) / dt * 16, y: (p.y - panLast.y) / dt * 16, t: now };
      view.ox += p.x - panLast.x;
      view.oy += p.y - panLast.y;
      panLast = p;
      schedule();
    } else if (e.pointerType === 'mouse') {
      const hit = hitNode(p.x, p.y);
      const id = hit?.id ?? null;
      if (id !== hoverId) {
        hoverId = id;
        canvas.style.cursor = hit ? 'pointer' : 'grab';
        schedule();
      }
    }
  }, { signal });

  const endPointer = e => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    canvas.style.cursor = 'grab';

    if (dragNode) {
      dragNode.fx = dragNode.fy = null;
      dragNode = null;
    }
    if (panLast) {
      // 平移惯性：松手速度够大才滑
      if (Math.hypot(panVelocity.x, panVelocity.y) > 1.2 && downInfo?.moved) {
        inertia = { vx: panVelocity.x, vy: panVelocity.y };
      }
      panLast = null;
    }
    // 点选 / 双击判定（没怎么移动、时长短）
    if (downInfo && !downInfo.moved && performance.now() - downInfo.time < 450) {
      const { nodeId } = downInfo;
      const isDouble = nodeId && nodeId === lastDown.id &&
        performance.now() - lastDown.time < 380;
      if (isDouble) {
        lastDown = { time: 0, id: null };
        const n = byId.get(nodeId);
        if (n) options.onNodeOpen?.(publicNode(n));
      } else {
        lastDown = { time: performance.now(), id: nodeId };
        if (nodeId) {
          haptic(6);
          focusNode(nodeId);
          options.onNodeTap?.(publicNode(byId.get(nodeId)));
        } else {
          hideCard();
          options.onBackgroundTap?.();
        }
      }
    }
    downInfo = null;
    schedule();
  };
  canvas.addEventListener('pointerup', endPointer, { signal });
  canvas.addEventListener('pointercancel', endPointer, { signal });
  canvas.addEventListener('contextmenu', e => e.preventDefault(), { signal });

  function zoomAt(sx, sy, factor) {
    const next = Math.min(2.8, Math.max(0.32, view.scale * factor));
    const k = next / view.scale;
    // 保持光标下的世界点不动
    view.ox = sx - W / 2 - (sx - W / 2 - view.ox) * k;
    view.oy = sy - H / 2 - (sy - H / 2 - view.oy) * k;
    view.scale = next;
  }
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    tween = null;
    const p = eventPos(e);
    zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0016));
    schedule();
  }, { signal, passive: false });

  /* ---- 尺寸 ---- */
  const resize = () => {
    dpr = Math.min(devicePixelRatio || 1, 2);
    W = canvas.clientWidth || 300;
    H = canvas.clientHeight || 300;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    schedule();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  setData(options.nodes || [], options.edges || []);

  return {
    setData,
    focusNode,
    resetView() { hideCard(); this.clearSearch(); tweenView(0, 0, 1); },
    getSelected: () => (selectedId ? publicNode(byId.get(selectedId)) : null),

    /**
     * 搜索高亮定位：命中节点加橙色光圈、其余变淡，并平滑居中第一个命中
     * （不弹信息卡，打字时不打扰）。空查询 = 清除高亮。
     * 返回命中的节点数组（skill 在前、分类在后）。
     * 配合 bindGraphSearch 用，或直接 graph.search(q)。
     */
    search(query, { center = true } = {}) {
      const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (!tokens.length) { this.clearSearch(); return []; }
      searchMatches = nodes
        .filter(n => tokens.every(t =>
          (n.label + ' ' + (n.meta || '')).toLowerCase().includes(t)))
        .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'skill' ? -1 : 1));
      searchIds = new Set(searchMatches.map(n => n.id));
      searchCursor = searchMatches.length ? 0 : -1;
      if (center && searchMatches.length) {
        const n = searchMatches[0];
        const s = Math.max(view.scale, 1.1);
        tweenView(-n.x * s, -n.y * s, s);
      }
      schedule();
      return searchMatches.map(publicNode);
    },
    /** 在搜索命中之间轮换：居中 + 选中 + 弹信息卡。返回当前节点或 null。 */
    focusNextMatch() {
      if (!searchMatches.length) return null;
      searchCursor = (searchCursor + 1) % searchMatches.length;
      const n = searchMatches[searchCursor];
      focusNode(n.id);
      return publicNode(n);
    },
    /** 直接高亮一组节点 id（不搜索），传空数组清除。 */
    highlightNodes(ids) {
      searchIds = ids?.length ? new Set(ids) : null;
      searchMatches = ids?.length ? nodes.filter(n => searchIds.has(n.id)) : [];
      searchCursor = searchMatches.length ? 0 : -1;
      schedule();
    },
    clearSearch() {
      searchIds = null;
      searchMatches = [];
      searchCursor = -1;
      schedule();
    },
    getSearchMatches: () => searchMatches.map(publicNode),
    destroy() {
      ac.abort();
      ro.disconnect();
      if (rafId != null) cancelAnimationFrame(rafId);
      card.remove();
    },
  };
}

/* ---------------- 入库：拖拽 / 粘贴 ---------------- */

/**
 * 从 DataTransfer 提取全部文件，文件夹递归展开。
 * 每个 File 会尽量带上 webkitRelativePath（形如 文件夹/子/SKILL.md），
 * 与现有 ingestFiles 的判断方式兼容。
 */
export async function extractDroppedFiles(dataTransfer) {
  const entries = [...(dataTransfer.items || [])]
    .map(i => i.webkitGetAsEntry?.())
    .filter(Boolean);
  if (!entries.length) return [...(dataTransfer.files || [])];

  const files = [];
  const walk = entry => new Promise(resolve => {
    if (entry.isFile) {
      entry.file(f => {
        try {
          Object.defineProperty(f, 'webkitRelativePath',
            { value: entry.fullPath.replace(/^\//, '') });
        } catch { /* 只读就放弃，ingestFiles 会退回用文件名 */ }
        files.push(f);
        resolve();
      }, () => resolve());
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const readBatch = () => reader.readEntries(async batch => {
        if (!batch.length) { resolve(); return; }
        for (const child of batch) await walk(child);
        readBatch(); // readEntries 可能分批返回，要读到空为止
      }, () => resolve());
      readBatch();
    } else resolve();
  });
  for (const entry of entries) await walk(entry);
  return files;
}

/**
 * 拖拽入库区：拖入高亮（.ix-drop-over + 兼容现有 .over 类）、
 * 放下回调文件（文件夹已展开）或文本/链接。
 *
 * bindDropZone(dropEl, { onFiles: ingestFiles, onText: handlePasteText })
 * 返回 destroy()。
 */
export function bindDropZone(el, { onFiles, onText } = {}) {
  ensureInteractionStyles();
  const ac = new AbortController();
  let depth = 0;
  const setOver = on => {
    el.classList.toggle('ix-drop-over', on);
    el.classList.toggle('over', on);
  };
  el.addEventListener('dragenter', e => {
    e.preventDefault();
    depth++;
    setOver(true);
  }, { signal: ac.signal });
  el.addEventListener('dragover', e => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setOver(true);
  }, { signal: ac.signal });
  el.addEventListener('dragleave', () => {
    if (--depth <= 0) { depth = 0; setOver(false); }
  }, { signal: ac.signal });
  el.addEventListener('drop', async e => {
    e.preventDefault();
    depth = 0;
    setOver(false);
    const files = await extractDroppedFiles(e.dataTransfer);
    if (files.length) { haptic(10); onFiles?.(files); return; }
    const text = e.dataTransfer.getData('text/uri-list') ||
      e.dataTransfer.getData('text/plain');
    if (text?.trim()) onText?.(text.trim());
  }, { signal: ac.signal });
  return () => { setOver(false); ac.abort(); };
}

/**
 * 判断粘贴文本的类型，入库识别用：
 * 'url'（单个链接）| 'skill-md'（带 frontmatter 或 # 标题的全文）| 'text'
 */
export function detectPasteKind(text) {
  const t = String(text || '').trim();
  if (/^https?:\/\/\S+$/.test(t)) return 'url';
  if (/^---\s*\n[\s\S]*?\n---/.test(t) || /^#\s+\S/m.test(t)) return 'skill-md';
  return 'text';
}

/**
 * 粘贴入库绑定。绑 document = 全局粘贴（默认在输入框里粘贴不拦截，
 * shouldHandle 可再加条件，如只在入库页生效）；
 * 绑某个 textarea = 只在它里面粘贴时触发。
 *
 * bindPasteTarget(document, {
 *   shouldHandle: () => view === 'add',
 *   onText: t => { const kind = detectPasteKind(t); ... },
 *   onFiles: files => ingestFiles(files),   // 粘贴了文件/截图
 * })
 * 返回 destroy()。
 */
export function bindPasteTarget(target, { onText, onFiles, shouldHandle, ignoreEditable = true } = {}) {
  const ac = new AbortController();
  target.addEventListener('paste', e => {
    if (shouldHandle && !shouldHandle(e)) return;
    const isEditable = e.target.closest?.('input, textarea, [contenteditable="true"]');
    const boundToEditable = target !== document && target !== window &&
      target.matches?.('input, textarea, [contenteditable="true"]');
    if (ignoreEditable && isEditable && !boundToEditable) return;

    const files = [...(e.clipboardData?.files || [])];
    if (files.length && onFiles) {
      e.preventDefault();
      onFiles(files);
      return;
    }
    const text = e.clipboardData?.getData('text/plain')?.trim();
    if (text && onText) {
      e.preventDefault();
      onText(text);
    }
  }, { signal: ac.signal });
  return () => ac.abort();
}

/* ---------------- 键盘快捷键 ---------------- */

/**
 * 桌面键盘：
 * - 按 / 聚焦搜索（在输入框里打字时不拦截，带修饰键不拦截）
 * - 按 Esc：先问 onEscape（返回 true 表示已处理，如关了详情），
 *   没处理且焦点在输入框则失焦，否则调 onBack（如 nav.back()）。
 *   注意 sheet 打开时 Esc 已被 bindSheet 拦截，这里不会重复触发。
 *
 * bindKeyboardShortcuts({
 *   onFocusSearch: () => document.getElementById('q')?.focus(),
 *   // 或直接传 searchInput: () => document.getElementById('q')
 *   onEscape: () => nav.back(),
 *   onBack: () => nav.back(),
 * })
 * 返回 destroy()。
 */
export function bindKeyboardShortcuts({ onFocusSearch, searchInput, onEscape, onBack } = {}) {
  const ac = new AbortController();
  document.addEventListener('keydown', e => {
    const editable = e.target.closest?.('input, textarea, [contenteditable="true"]');

    if (e.key === '/' && !editable && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const input = typeof searchInput === 'function' ? searchInput() : searchInput;
      if (input) {
        e.preventDefault();
        input.focus();
        input.select?.();
      } else if (onFocusSearch) {
        e.preventDefault();
        onFocusSearch();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (onEscape?.()) return;
      if (editable) { e.target.blur(); return; }
      onBack?.();
    }
  }, { signal: ac.signal });
  return () => ac.abort();
}

/* ============================================================
 * 深化模块：入库识别 / 分类管理 / 图谱切换与搜索 / 文件同步
 * 原则不变：不堆按钮——反馈靠 toast 与一张确认 sheet，
 * 改分类靠点分类签弹出两步选择，管理类操作收进长按菜单和 sheet。
 * ============================================================ */

let supplementStylesInjected = false;
function ensureSupplementStyles() {
  ensureInteractionStyles();
  if (supplementStylesInjected) return;
  supplementStylesInjected = true;
  const style = document.createElement('style');
  style.id = 'ix-styles-2';
  style.textContent = `
  /* 进度 toast 转圈 */
  .ix-spinner{flex:none;width:16px;height:16px;border-radius:999px;
    border:2px solid rgba(255,255,255,.35);border-top-color:#fff;
    animation:ix-spin .7s linear infinite}
  @keyframes ix-spin{to{transform:rotate(360deg)}}
  /* 通用 sheet 内部排版（复用 style.css 的 .sheet-wrap/.sheet） */
  .ix-sheet-title{font-size:20px;font-weight:700;margin:2px 0 0}
  .ix-sheet-sub{color:var(--muted,#64748b);font-size:14px;margin:0}
  .ix-sheet-foot{display:flex;gap:10px;margin-top:6px}
  .ix-sheet-foot .primary{flex:1}
  .ix-sheet-foot .ghost{flex:none}
  .ix-pick-row{display:flex;justify-content:space-between;align-items:center;width:100%;
    padding:15px 16px;border:1px solid var(--line,#dbe7fb);border-radius:14px;
    background:var(--bg,#eef4ff);color:var(--text,#0f172a);font-size:16px;
    cursor:pointer;text-align:left;font-family:inherit}
  .ix-pick-row:active{transform:scale(.99)}
  .ix-pick-row .chev{color:var(--muted,#64748b)}
  /* 入库确认列表 */
  .ix-review-item{border:1px solid var(--line,#dbe7fb);border-radius:16px;
    padding:14px 16px;display:flex;flex-direction:column;gap:8px;
    background:var(--surface,#fff)}
  .ix-review-item.off{opacity:.45}
  .ix-review-head{display:flex;align-items:flex-start;gap:10px}
  .ix-review-name{flex:1;min-width:0;font-size:16px;font-weight:650;
    white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .ix-review-desc{color:var(--muted,#64748b);font-size:13px;display:-webkit-box;
    -webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .ix-review-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .ix-chip{border:1px solid var(--line,#dbe7fb);background:rgba(37,99,235,.08);
    color:var(--blue,#2563eb);border-radius:999px;padding:5px 12px;font-size:13px;
    cursor:pointer;font-family:inherit}
  .ix-chip:active{transform:scale(.96)}
  .ix-badge{border-radius:999px;padding:4px 10px;font-size:12px;font-weight:600;
    background:rgba(245,158,11,.16);color:#b45309}
  @media(prefers-color-scheme:dark){.ix-badge{color:#fbbf24}}
  .ix-review-toggle{flex:none;width:20px;height:20px;accent-color:var(--blue,#2563eb);
    cursor:pointer;margin-top:2px}
  /* 分类管理 */
  .ix-manage-row{display:flex;align-items:center;gap:10px;padding:12px 14px;
    border:1px solid var(--line,#dbe7fb);border-radius:14px;background:var(--bg,#eef4ff)}
  .ix-manage-name{flex:1;min-width:0;font-size:16px;white-space:nowrap;
    overflow:hidden;text-overflow:ellipsis}
  .ix-manage-count{color:var(--muted,#64748b);font-size:13px;flex:none}
  .ix-mini-btn{flex:none;border:1px solid var(--line,#dbe7fb);background:transparent;
    color:var(--blue,#2563eb);border-radius:10px;padding:7px 13px;font-size:14px;
    cursor:pointer;font-family:inherit}
  .ix-mini-btn.danger{color:#dc2626}
  .ix-mini-btn.confirm{background:#dc2626;border-color:#dc2626;color:#fff;font-weight:600}
  .ix-inline-form{display:flex;gap:8px;align-items:center}
  .ix-inline-form input{flex:1;min-width:0}
  /* 分段切换（图谱 分类|标签） */
  .ix-segmented{display:inline-flex;gap:3px;padding:4px;border-radius:999px;
    background:color-mix(in srgb,var(--surface,#fff) 90%,transparent);
    backdrop-filter:blur(12px);border:1px solid var(--line,#dbe7fb);
    box-shadow:0 8px 24px rgba(10,22,40,.14)}
  .ix-segmented button{border:none;background:transparent;color:var(--muted,#64748b);
    font-size:14px;padding:7px 18px;border-radius:999px;cursor:pointer;font-family:inherit}
  .ix-segmented button.on{background:linear-gradient(135deg,var(--deep,#1d4ed8),#3b82f6);
    color:#fff;font-weight:600}
  /* 同步 sheet 两行入口 */
  .ix-sync-row{display:flex;align-items:center;gap:14px;width:100%;padding:16px;
    border:1px solid var(--line,#dbe7fb);border-radius:16px;background:var(--bg,#eef4ff);
    color:var(--text,#0f172a);cursor:pointer;text-align:left;font-family:inherit}
  .ix-sync-row:active{transform:scale(.99)}
  .ix-sync-row-main{flex:1;min-width:0}
  .ix-sync-row-title{font-size:16px;font-weight:650}
  .ix-sync-row-desc{color:var(--muted,#64748b);font-size:13px;margin-top:2px}
  .ix-sync-row .chev{color:var(--muted,#64748b);font-size:18px}`;
  document.head.appendChild(style);
}

/**
 * 内部：打开一张 sheet（复用现有 .sheet-wrap/.sheet 样式 +
 * bindSheet 的下拉/Esc/点空白关闭），支持多层叠加（如确认页上再开分类选择）。
 * 返回 { wrap, sheet, close }；onClose 只回调一次。
 */
function openSheet(html, { onClose } = {}) {
  ensureSupplementStyles();
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet">${html}</div>`;
  document.body.appendChild(wrap);
  const sheet = wrap.querySelector('.sheet');
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    destroyBind();
    wrap.remove();
    onClose?.();
  };
  const destroyBind = bindSheet(wrap, sheet, { onClose: cleanup });
  const close = () => {
    if (closed) return;
    destroyBind();
    animateSheetOut(wrap, sheet, cleanup);
  };
  return { wrap, sheet, close };
}

/* ---------------- 入库：识别反馈 / 去重 / 改分类确认 ---------------- */

/**
 * 解析 GitHub 链接，识别反馈与入库用。认不出返回 null。
 * 支持：github.com/owner/repo(.git)、/tree/分支/路径、/blob/分支/路径、
 * raw.githubusercontent.com/owner/repo/分支/路径。
 * 返回 { owner, repo, branch, path, kind: 'repo'|'folder'|'file', label: 'owner/repo' }
 */
export function parseGitHubUrl(text) {
  const t = String(text || '').trim();
  let m = t.match(/^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/i);
  if (m) {
    return { owner: m[1], repo: m[2], branch: m[3], path: m[4],
      kind: 'file', label: `${m[1]}/${m[2]}` };
  }
  m = t.match(/^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/#?]+?)(?:\.git)?(?:\/(tree|blob)\/([^/]+)(?:\/(.+?))?)?\/?(?:[?#].*)?$/i);
  if (!m) return null;
  const [, owner, repo, mode, branch, path] = m;
  return {
    owner, repo, branch: branch || '', path: path || '',
    kind: mode === 'blob' ? 'file' : mode === 'tree' ? 'folder' : 'repo',
    label: `${owner}/${repo}`,
  };
}

/**
 * 入库前查重：先按来源链接（忽略尾斜杠/.git/大小写），再按名字（忽略大小写空格）。
 * 返回与 incoming 一一对应的 [{ skill, duplicate, reason }]，
 * duplicate 是仓库里已有的那件（没有则 null），reason: 'url'|'name'|null。
 * 返回值可直接喂给 showIngestReview。
 */
export function findDuplicates(incoming, existing) {
  const normUrl = u => String(u || '').trim().toLowerCase()
    .replace(/\/$/, '').replace(/\.git$/, '').replace(/\/$/, '');
  const normName = n => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return incoming.map(skill => {
    let duplicate = null, reason = null;
    if (skill.source_url) {
      duplicate = existing.find(s => s.source_url &&
        normUrl(s.source_url) === normUrl(skill.source_url)) || null;
      if (duplicate) reason = 'url';
    }
    if (!duplicate) {
      duplicate = existing.find(s => normName(s.name) === normName(skill.name)) || null;
      if (duplicate) reason = 'name';
    }
    return { skill, duplicate, reason };
  });
}

/**
 * 识别进行中的反馈 toast（拖拽/粘贴/GitHub 拉取时用）：
 *
 * const fb = showProgressToast('正在识别 GitHub 仓库…');
 * fb.update('找到 3 件，正在分类…');
 * fb.success('识别完成');        // 或 fb.fail('链接打不开')
 */
export function showProgressToast(message) {
  ensureSupplementStyles();
  currentToast?.dismiss(true);
  const el = document.createElement('div');
  el.className = 'ix-toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="ix-spinner"></span><span class="ix-toast-msg"></span>`;
  const msg = el.querySelector('.ix-toast-msg');
  msg.textContent = message;
  document.body.appendChild(el);
  let done = false;
  const finish = (text, ms) => {
    if (done) return;
    done = true;
    el.querySelector('.ix-spinner')?.remove();
    msg.textContent = text;
    setTimeout(() => {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 240);
    }, ms);
  };
  return {
    update(text) { if (!done) msg.textContent = text; },
    success(text = '完成') { finish(text, 2200); },
    fail(text = '没识别出来') { finish(text, 3400); },
    dismiss() { if (!done) { done = true; el.remove(); } },
  };
}

/** 入库结果一句话反馈：showIngestResult({ added:2, updated:1, skipped:1 }) */
export function showIngestResult({ added = 0, updated = 0, skipped = 0 } = {}) {
  const parts = [];
  if (added) parts.push(`新增 ${added} 件`);
  if (updated) parts.push(`更新 ${updated} 件`);
  if (skipped) parts.push(`跳过 ${skipped} 件`);
  showToast(parts.length ? `入库完成：${parts.join('，')}` : '没有入库的内容');
}

/**
 * 两步选分类 sheet：先大类、再小分类，点完即回。
 * taxonomy 传合并了自定义分类的对象 { 大类: [小分类...] }；
 * counts 可选 { 大类: 件数 }，显示在行尾。
 * onPick({ category, subcategory })；取消（下拉/Esc/点空白）调 onCancel。
 */
export function showCategoryPicker({ taxonomy, counts, title = '选分类', onPick, onCancel } = {}) {
  let picked = false;
  const { sheet, close } = openSheet(`
    <div class="ix-sheet-title">${escapeHTML(title)}</div>
    <div class="ix-pick-body" style="display:flex;flex-direction:column;gap:8px"></div>`,
    { onClose: () => { if (!picked) onCancel?.(); } });
  const body = sheet.querySelector('.ix-pick-body');

  const renderCats = () => {
    body.innerHTML = Object.keys(taxonomy).map(cat => `
      <button class="ix-pick-row" data-cat="${escapeHTML(cat)}">
        <span>${escapeHTML(cat)}</span>
        <span class="chev">${counts?.[cat] != null ? counts[cat] + ' 件 ' : ''}›</span>
      </button>`).join('');
  };
  const renderSubs = cat => {
    const subs = taxonomy[cat] || [];
    if (!subs.length) { finish(cat, ''); return; }
    body.innerHTML = `
      <button class="ghost" data-back style="align-self:flex-start">‹ ${escapeHTML(cat)}</button>` +
      subs.map(sub => `
        <button class="ix-pick-row" data-sub="${escapeHTML(sub)}">
          <span>${escapeHTML(sub)}</span><span class="chev">›</span>
        </button>`).join('');
    body.querySelector('[data-back]').onclick = renderCats;
    body.querySelectorAll('[data-sub]').forEach(btn => {
      btn.onclick = () => finish(cat, btn.dataset.sub);
    });
  };
  const finish = (category, subcategory) => {
    picked = true;
    close();
    onPick?.({ category, subcategory });
  };
  body.addEventListener('click', e => {
    const btn = e.target.closest('[data-cat]');
    if (btn) renderSubs(btn.dataset.cat);
  });
  renderCats();
  return { close };
}

/**
 * 入库确认 sheet：识别结果一屏看清，入库前可改、可跳过。
 *
 * showIngestReview({
 *   items,            // findDuplicates 的返回值，或纯 skill 数组
 *   taxonomy,         // 合并自定义分类后的 { 大类: [小分类] }
 *   sourceLabel,      // 如 'GitHub · owner/repo' / '拖拽文件夹' / '粘贴文本'
 *   onConfirm,        // (selected) => selected: [{ skill, action:'add'|'update', duplicate }]
 *   onCancel,
 * })
 * 每件：名字/说明、分类签（点开两步改分类）、重复徽标「已在仓库 · 将更新」、
 * 右侧勾选（取消勾选 = 跳过这件）。底部按钮实时显示将入库件数。
 * 内部操作的是副本，取消不污染原数据；确认时 skill 已带上改好的分类。
 */
export function showIngestReview({ items, taxonomy, sourceLabel, onConfirm, onCancel } = {}) {
  const rows = items.map(it => {
    const skill = { ...(it.skill || it) };
    return { skill, duplicate: it.duplicate || null, include: true };
  });
  let confirmed = false;
  const { sheet, close } = openSheet(`
    <div class="ix-sheet-title">识别到 ${rows.length} 件</div>
    ${sourceLabel ? `<p class="ix-sheet-sub">${escapeHTML(sourceLabel)} · 点分类签可改，取消勾选则跳过</p>` : ''}
    <div class="ix-review-list" style="display:flex;flex-direction:column;gap:10px"></div>
    <div class="ix-sheet-foot">
      <button class="ghost" data-cancel>取消</button>
      <button class="primary" data-confirm></button>
    </div>`,
    { onClose: () => { if (!confirmed) onCancel?.(); } });
  const list = sheet.querySelector('.ix-review-list');
  const confirmBtn = sheet.querySelector('[data-confirm]');

  const render = () => {
    list.innerHTML = rows.map((r, i) => `
      <div class="ix-review-item${r.include ? '' : ' off'}">
        <div class="ix-review-head">
          <div class="ix-review-name">${escapeHTML(r.skill.name)}</div>
          <input type="checkbox" class="ix-review-toggle" data-toggle="${i}"
            ${r.include ? 'checked' : ''} aria-label="入库这件" />
        </div>
        ${r.skill.description ? `<div class="ix-review-desc">${escapeHTML(r.skill.description)}</div>` : ''}
        <div class="ix-review-meta">
          <button class="ix-chip" data-cat="${i}">${escapeHTML(r.skill.category)}${r.skill.subcategory ? ' / ' + escapeHTML(r.skill.subcategory) : ''} ✎</button>
          ${r.duplicate ? `<span class="ix-badge">已在仓库 · 将更新</span>` : ''}
        </div>
      </div>`).join('');
    const n = rows.filter(r => r.include).length;
    const upd = rows.filter(r => r.include && r.duplicate).length;
    confirmBtn.textContent = n ? `入库 ${n} 件${upd ? `（含更新 ${upd}）` : ''}` : '没有要入库的';
    confirmBtn.disabled = !n;
    confirmBtn.style.opacity = n ? '' : '.5';
  };
  list.addEventListener('change', e => {
    const t = e.target.closest('[data-toggle]');
    if (t) { rows[+t.dataset.toggle].include = t.checked; render(); }
  });
  list.addEventListener('click', e => {
    const chip = e.target.closest('[data-cat]');
    if (!chip) return;
    const row = rows[+chip.dataset.cat];
    showCategoryPicker({
      taxonomy,
      title: `「${row.skill.name}」放哪类`,
      onPick: ({ category, subcategory }) => {
        row.skill.category = category;
        row.skill.subcategory = subcategory;
        render();
      },
    });
  });
  sheet.querySelector('[data-cancel]').onclick = () => close();
  confirmBtn.onclick = () => {
    confirmed = true;
    const selected = rows.filter(r => r.include).map(r => ({
      skill: r.skill,
      duplicate: r.duplicate,
      action: r.duplicate ? 'update' : 'add',
    }));
    close();
    onConfirm?.(selected);
  };
  render();
  return { close };
}

/* ---------------- 分类：空分类隐藏 / 自定义增删改名 ---------------- */

/**
 * 只返回有货的分类（空分类隐藏），保持 taxonomy 顺序，
 * 自定义分类（customCategories 里的名字）排在后面；
 * skill 里出现但 taxonomy 没有的分类/小分类也兜底收进来，不丢货。
 * 返回 [{ category, count, subs: [{ name, count }] }]，subs 同样只留有货的。
 */
export function visibleCategories(taxonomy, skills, customCategories = []) {
  const order = [...Object.keys(taxonomy),
    ...customCategories.filter(c => !(c in taxonomy))];
  for (const s of skills) if (!order.includes(s.category)) order.push(s.category);
  return order.map(category => {
    const inCat = skills.filter(s => s.category === category);
    if (!inCat.length) return null;
    const subOrder = [...(taxonomy[category] || [])];
    for (const s of inCat) if (!subOrder.includes(s.subcategory)) subOrder.push(s.subcategory);
    const subs = subOrder
      .map(name => ({ name, count: inCat.filter(s => s.subcategory === name).length }))
      .filter(s => s.count > 0);
    return { category, count: inCat.length, subs };
  }).filter(Boolean);
}

/** 分类行长按菜单项（配合 bindItemMenu 用在 [data-cat] 上）。 */
export function categoryContextItems() {
  return [
    { id: 'rename-category', label: '改名' },
    { id: 'delete-category', label: '删除分类', danger: true },
    { id: 'manage-categories', label: '管理全部分类…' },
  ];
}

/**
 * 一行输入的轻量 sheet（改名/新增分类用，不用系统 prompt）。
 * validate(value) 返回错误文案字符串则拦下并 toast 提示。
 * onConfirm(value) 可返回 false 拦下关闭（如重名）。
 */
export function showTextPrompt({ title, initial = '', placeholder = '', confirmLabel = '保存', validate, onConfirm, onCancel } = {}) {
  let done = false;
  const { sheet, close } = openSheet(`
    <div class="ix-sheet-title">${escapeHTML(title)}</div>
    <input class="ix-prompt-input" value="${escapeHTML(initial)}"
      placeholder="${escapeHTML(placeholder)}" />
    <div class="ix-sheet-foot">
      <button class="ghost" data-cancel>取消</button>
      <button class="primary" data-ok>${escapeHTML(confirmLabel)}</button>
    </div>`,
    { onClose: () => { if (!done) onCancel?.(); } });
  const input = sheet.querySelector('.ix-prompt-input');
  const submit = async () => {
    const value = input.value.trim();
    const err = validate?.(value);
    if (err) { showToast(err); input.focus(); return; }
    if (await onConfirm?.(value) === false) return;
    done = true;
    close();
  };
  sheet.querySelector('[data-ok]').onclick = submit;
  sheet.querySelector('[data-cancel]').onclick = () => close();
  input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
  setTimeout(() => { input.focus(); input.select(); }, 60);
  return { close };
}

/**
 * 分类管理 sheet（自定义增删改名，收在一处，首页不堆按钮）：
 *
 * showCategoryManager({
 *   categories: [{ name, count, builtin }],  // builtin 的也可改名/删，由回调决定
 *   onAdd:    name => {},          // 返回 false 或抛错 = 失败，界面不更新并 toast
 *   onRename: (oldName, newName) => {},   // 协调者负责把 skills 的 category 一并改
 *   onDelete: name => {},          // 协调者决定里面 skill 去哪（如变未分类）
 * })
 * 删除是两步确认（按钮变红「确认删除」），有货的分类会标件数提醒。
 */
export function showCategoryManager({ categories, onAdd, onRename, onDelete } = {}) {
  let list = categories.map(c => ({ count: 0, ...c }));
  const { sheet, close } = openSheet(`
    <div class="ix-sheet-title">管理分类</div>
    <p class="ix-sheet-sub">改名会同步改掉里面 Skill 的分类；删除分类不删 Skill。</p>
    <div class="ix-manage-list" style="display:flex;flex-direction:column;gap:8px"></div>
    <div class="ix-inline-form">
      <input class="ix-add-input" placeholder="新分类名字" />
      <button class="primary" data-add style="flex:none">新增</button>
    </div>`);
  const listEl = sheet.querySelector('.ix-manage-list');
  const addInput = sheet.querySelector('.ix-add-input');
  let editing = null;      // 正在改名的分类名
  let confirming = null;   // 正在等二次确认删除的分类名
  let confirmTimer = null;

  const run = async (fn, successMsg) => {
    try {
      if (await fn() === false) return false;
      if (successMsg) showToast(successMsg);
      return true;
    } catch (e) {
      showToast(e.message || '操作失败');
      return false;
    }
  };

  const render = () => {
    listEl.innerHTML = list.map(c => editing === c.name ? `
      <div class="ix-manage-row">
        <div class="ix-inline-form" style="flex:1">
          <input class="ix-rename-input" value="${escapeHTML(c.name)}" />
          <button class="ix-mini-btn" data-save-rename="${escapeHTML(c.name)}">保存</button>
          <button class="ix-mini-btn" data-cancel-rename>取消</button>
        </div>
      </div>` : `
      <div class="ix-manage-row">
        <span class="ix-manage-name">${escapeHTML(c.name)}</span>
        <span class="ix-manage-count">${c.count} 件</span>
        <button class="ix-mini-btn" data-rename="${escapeHTML(c.name)}">改名</button>
        <button class="ix-mini-btn danger${confirming === c.name ? ' confirm' : ''}"
          data-delete="${escapeHTML(c.name)}">${confirming === c.name
            ? (c.count ? `确认删除（${c.count} 件去未分类）` : '确认删除')
            : '删除'}</button>
      </div>`).join('') ||
      `<p class="ix-sheet-sub">还没有分类，在下面新增。</p>`;
    listEl.querySelector('.ix-rename-input')?.focus();
    listEl.querySelector('.ix-rename-input')?.select();
  };

  listEl.addEventListener('click', async e => {
    const renameBtn = e.target.closest('[data-rename]');
    if (renameBtn) { editing = renameBtn.dataset.rename; confirming = null; render(); return; }
    if (e.target.closest('[data-cancel-rename]')) { editing = null; render(); return; }
    const saveBtn = e.target.closest('[data-save-rename]');
    if (saveBtn) {
      const oldName = saveBtn.dataset.saveRename;
      const newName = listEl.querySelector('.ix-rename-input').value.trim();
      if (!newName) { showToast('名字不能为空'); return; }
      if (newName !== oldName && list.some(c => c.name === newName)) {
        showToast('已经有这个分类了'); return;
      }
      if (await run(() => onRename?.(oldName, newName), '已改名')) {
        list = list.map(c => c.name === oldName ? { ...c, name: newName } : c);
        editing = null;
        render();
      }
      return;
    }
    const delBtn = e.target.closest('[data-delete]');
    if (delBtn) {
      const name = delBtn.dataset.delete;
      if (confirming !== name) {
        confirming = name;
        render();
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(() => { confirming = null; render(); }, 3200);
        return;
      }
      clearTimeout(confirmTimer);
      confirming = null;
      if (await run(() => onDelete?.(name), '分类已删除')) {
        list = list.filter(c => c.name !== name);
        render();
      } else render();
    }
  });
  listEl.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.classList.contains('ix-rename-input')) {
      listEl.querySelector('[data-save-rename]')?.click();
    }
  });
  const doAdd = async () => {
    const name = addInput.value.trim();
    if (!name) { showToast('先填分类名字'); return; }
    if (list.some(c => c.name === name)) { showToast('已经有这个分类了'); return; }
    if (await run(() => onAdd?.(name), '分类已新增')) {
      list = [...list, { name, count: 0 }];
      addInput.value = '';
      render();
    }
  };
  sheet.querySelector('[data-add]').onclick = doAdd;
  addInput.addEventListener('keydown', e => { if (e.key === 'Enter') doAdd(); });
  render();
  return { close };
}

/* ---------------- 图谱：按分类/标签建数据、模式切换、搜索定位 ---------------- */

/**
 * 由 skills 生成图谱数据（喂给 createGraph / graph.setData）。
 * mode:'category' 按大类连；mode:'tag' 按标签连（没标签的归「未打标签」）。
 * 节点 id：分类 cat:名字 / 标签 tag:名字 / skill 用 skill.id；
 * kind 仍只有 'category'|'skill'（标签节点算 category 样式），
 * meta 给信息卡用。点标签节点时靠 id 前缀区分。
 */
export function buildGraphData(skills, { mode = 'category', expandedCats = null } = {}) {
  // 分级展开：子技能不平铺（合集单节点）；skill 多时默认只一级分类+合集/收藏，点分类展开
  const top = skills.filter(s=>!s.parent_id);
  const many = top.length>40 && !expandedCats;
  const shown = many ? top.filter(s=>s.is_collection||s.favorite) : top;
  const skillNodes = shown.map(s => ({
    id: s.id, label: s.name, kind: 'skill',
    description: s.scene||s.description||'',
    copyText: s.install_cmd||s.content||s.name,
    meta: `${s.type} · ${s.category}/${s.subcategory}${s.is_collection?' · 合集':''}`,
  }));
  const groupNodes = new Map();
  const edges = [];
  const ensureGroup = (id, label, meta) => {
    if (!groupNodes.has(id)) groupNodes.set(id, { id, label, kind: 'category', count: 0, meta });
    groupNodes.get(id).count++;
    return id;
  };
  for (const s of shown) {
    if (mode === 'tag') {
      const tags = s.tags?.length ? s.tags : ['未打标签'];
      for (const tag of tags) {
        const id = ensureGroup('tag:' + tag, tag === '未打标签' ? tag : '#' + tag, '标签');
        edges.push({ source: id, target: s.id });
      }
    } else {
      const id = ensureGroup('cat:' + s.category, s.category, '分类');
      edges.push({ source: id, target: s.id });
    }
  }
  if (many && mode!=='tag') for(const s of top) if(!shown.includes(s)) ensureGroup('cat:'+s.category,s.category,'分类');
  // meta 带上件数
  for (const g of groupNodes.values()) g.meta = `${g.meta} · ${g.count} 件 Skill`;
  return { nodes: [...groupNodes.values(), ...skillNodes], edges };
}

/**
 * 分段切换控件（图谱页「分类 | 标签」用，悬浮在画布角上）：
 *
 * const seg = createSegmentedControl({
 *   options: [{ value: 'category', label: '分类' }, { value: 'tag', label: '标签' }],
 *   value: 'category',
 *   onChange: mode => graph.setData(...buildGraphData(skills, { mode }) 的 nodes/edges),
 * });
 * graphWrap.appendChild(seg.el);   // 定位由协调者给 seg.el.style
 * seg.setValue('tag'); seg.destroy();
 */
export function createSegmentedControl({ options, value, onChange } = {}) {
  ensureSupplementStyles();
  const el = document.createElement('div');
  el.className = 'ix-segmented';
  el.setAttribute('role', 'tablist');
  let current = value ?? options[0]?.value;
  const render = () => {
    el.innerHTML = options.map(o =>
      `<button role="tab" data-value="${escapeHTML(o.value)}"
        class="${o.value === current ? 'on' : ''}"
        aria-selected="${o.value === current}">${escapeHTML(o.label)}</button>`).join('');
  };
  el.addEventListener('click', e => {
    const btn = e.target.closest('[data-value]');
    if (!btn || btn.dataset.value === current) return;
    current = btn.dataset.value;
    haptic(6);
    render();
    onChange?.(current);
  });
  render();
  return {
    el,
    getValue: () => current,
    setValue(v) { current = v; render(); },
    destroy() { el.remove(); },
  };
}

/**
 * 图谱搜索框绑定：输入即高亮命中节点并居中第一个，
 * 回车在命中之间轮换定位，清空恢复全图。
 * bindGraphSearch(inputEl, graph, { onMatches: nodes => {} })
 * 返回 { clear, destroy }（内部复用 bindSearch，含清除按钮）。
 */
export function bindGraphSearch(input, graph, { onMatches } = {}) {
  const search = bindSearch(input, {
    onQuery: q => onMatches?.(graph.search(q)),
    onSubmit: () => graph.focusNextMatch(),
  });
  return {
    clear: () => { search.clear(); graph.clearSearch(); },
    destroy: () => { search.destroy(); graph.clearSearch(); },
  };
}

/* ---------------- 同步：导入 / 导出文件 ---------------- */

/** 导出文件内容（带版本标记，导入时好校验）。 */
export function makeExportPayload(skills) {
  return {
    app: 'skill-vault',
    version: 1,
    exported_at: new Date().toISOString(),
    skills,
  };
}

/**
 * 校验导入数据，返回 skills 数组；格式不对抛中文错误。
 * 兼容裸数组（直接是 skills 列表）。
 */
export function parseImportPayload(data) {
  const skills = Array.isArray(data) ? data : data?.skills;
  if (!Array.isArray(skills)) throw new Error('这个文件不是 Skill 仓库的导出文件');
  const valid = skills.filter(s => s && typeof s === 'object' && s.name);
  if (!valid.length && skills.length) throw new Error('文件里没有能识别的 Skill');
  return valid;
}

/** 把数据下载成 JSON 文件（导出同步用）。 */
export function downloadJSON(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** 读取并解析 JSON 文件，失败抛中文错误。 */
export async function readJSONFile(file) {
  let text;
  try { text = await file.text(); }
  catch { throw new Error('文件读不出来'); }
  try { return JSON.parse(text); }
  catch { throw new Error('文件不是有效的 JSON'); }
}

/**
 * 绑定导入文件 input：选完文件解析好回调 onData(data, file)，
 * 协调者再 parseImportPayload + findDuplicates + showIngestReview 合并。
 * 选同一个文件两次也能触发。返回 destroy()。
 */
export function bindImportFile(input, { onData, onError } = {}) {
  const ac = new AbortController();
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try { onData?.(await readJSONFile(file), file); }
    catch (e) { (onError || (err => showToast(err.message)))(e); }
  }, { signal: ac.signal });
  return () => ac.abort();
}

/**
 * 同步入口 sheet（点顶栏同步状态打开，不在首页堆按钮）：
 * 两行：导出仓库文件 / 导入仓库文件，外加一行当前同步状态说明。
 *
 * showSyncSheet({
 *   statusText: '本地模式 · 共 12 件',
 *   onExport: () => makeExportPayload(skills),   // 返回数据则自动下载；
 *                                                // 返回 false 表示自己处理
 *   exportFilename: 'skill-vault-20261226.json', // 可选，默认按日期生成
 *   onImport: (data, file) => { ...合并逻辑... },
 * })
 */
export function showSyncSheet({ statusText, onExport, onImport, exportFilename } = {}) {
  const { sheet, close } = openSheet(`
    <div class="ix-sheet-title">同步</div>
    ${statusText ? `<p class="ix-sheet-sub">${escapeHTML(statusText)}</p>` : ''}
    <button class="ix-sync-row" data-export>
      <span class="ix-sync-row-main">
        <span class="ix-sync-row-title">导出仓库文件</span>
        <span class="ix-sync-row-desc" style="display:block">把全部 Skill 存成一个 JSON，换设备导入即可</span>
      </span><span class="chev">›</span>
    </button>
    <button class="ix-sync-row" data-import>
      <span class="ix-sync-row-main">
        <span class="ix-sync-row-title">导入仓库文件</span>
        <span class="ix-sync-row-desc" style="display:block">从导出的 JSON 合并进来，重复的会提示</span>
      </span><span class="chev">›</span>
    </button>
    <input type="file" accept=".json,application/json" hidden data-file />`);
  const fileInput = sheet.querySelector('[data-file]');
  bindImportFile(fileInput, {
    onData: (data, file) => { close(); onImport?.(data, file); },
  });
  sheet.querySelector('[data-import]').onclick = () => fileInput.click();
  sheet.querySelector('[data-export]').onclick = async () => {
    try {
      const data = await onExport?.();
      if (data === false || data == null) return;
      const name = exportFilename ||
        `skill-vault-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.json`;
      downloadJSON(name, data);
      showToast('已导出 ' + name);
      close();
    } catch (e) {
      showToast('导出失败：' + (e.message || e));
    }
  };
  return { close };
}
