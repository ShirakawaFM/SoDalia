/*
 * host/bootGuard.ts
 *
 * The React-independent error panel of the visualizer host page.
 *
 * index.html carries an inline copy of this guard that runs before the module bundle. This file
 * installs the same guard again at the earliest statement of the module entry, for the case where
 * the inline script never ran. Both copies share one global API (`window.__sodaFoliaBoot`) and one
 * error list (`window.__sodaFoliaErrors`), so a report from either side lands in the same panel.
 *
 * The panel is plain DOM appended to <html> (a sibling of <body>, outside #root), so it survives
 * React unmounting the whole tree. Nothing in here imports React, and nothing in here may throw.
 */

export interface SodaFoliaErrorEntry {
  kind: string;
  title?: string;
  message: string;
  /** file:line:column, or the attributes of a failed resource. */
  where?: string;
  /** Stack (first 4 frames) or componentStack. */
  detail?: string;
  time?: string;
  /** Entries with the same key replace each other, so the startup timeout is reported once. */
  replace?: string;
}

export interface SodaFoliaBootApi {
  /** True when the guard was installed by the inline script in index.html. */
  inline: boolean;
  /** True once the module entry (host/main.tsx) started executing. */
  module: boolean;
  errors: SodaFoliaErrorEntry[];
  report: (entry: SodaFoliaErrorEntry) => void;
  markModule: () => void;
  /** Removes a panel that only shows the startup timeout, once #root did render after all. */
  settle: () => void;
}

declare global {
  interface Window {
    __sodaFoliaBoot?: SodaFoliaBootApi;
    __sodaFoliaErrors?: SodaFoliaErrorEntry[];
  }
}

const MAX_ITEMS = 6;
const STARTUP_TIMEOUT_MS = 8000;
const PRE_STYLE =
  'margin:8px 0 0;padding:10px 12px;background:#f3f3f3;border:1px solid #ccc;font-family:inherit;font-size:18px;line-height:1.6;white-space:pre-wrap;word-break:break-all;';
const PANEL_STYLE =
  'position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;box-sizing:border-box;overflow:auto;padding:24px 28px 48px 552px;background:#ffffff;color:#000000;font-family:Consolas,"Courier New","Microsoft YaHei",monospace;font-size:18px;line-height:1.7;white-space:normal;word-break:break-all;pointer-events:auto;text-align:left;';

function clip(text: unknown, max: number): string {
  const s = String(text == null ? '' : text);
  return s.length > max ? `${s.slice(0, max)} …(已截断)` : s;
}

function toText(value: unknown): string {
  try {
    if (value === undefined) return 'undefined';
    if (value === null) return 'null';
    if (value instanceof Error) return value.stack || `${value.name}: ${value.message}`;
    if (typeof value === 'object') {
      const candidate = value as { name?: unknown; message?: unknown; stack?: unknown };
      const name = candidate.name ? `${String(candidate.name)}: ` : '';
      const message = candidate.message !== undefined ? String(candidate.message) : JSON.stringify(value);
      return name + message + (typeof candidate.stack === 'string' ? `\n${candidate.stack}` : '');
    }
    return String(value);
  } catch {
    return '[无法序列化的错误对象]';
  }
}

function firstLines(text: unknown, count: number): string {
  const lines = String(text == null ? '' : text).split(/\r?\n/);
  const out = lines.slice(0, count);
  if (lines.length > count) out.push(`… (共 ${lines.length} 行，只显示前 ${count} 行)`);
  return out.join('\n');
}

/** The first `count` stack frames. V8 repeats the message as line 1 of `stack`; that line is dropped. */
function stackDetail(error: unknown, count: number): string {
  try {
    const candidate = error as { stack?: unknown; message?: unknown } | null | undefined;
    if (!candidate || typeof candidate.stack !== 'string' || !candidate.stack) return '';
    const lines = candidate.stack.split(/\r?\n/);
    if (lines.length > 1 && typeof candidate.message === 'string' && candidate.message && lines[0].indexOf(candidate.message) !== -1) {
      lines.shift();
    }
    return firstLines(lines.join('\n'), count);
  } catch {
    return '';
  }
}

/** file:line:column of an error: Firefox's fileName, else the browser's source, else the first stack frame. */
function errorLocation(error: unknown, source: string, lineno: number, colno: number): string {
  try {
    const candidate = error as { fileName?: unknown; lineNumber?: unknown; columnNumber?: unknown; stack?: unknown } | null | undefined;
    if (candidate && typeof candidate.fileName === 'string' && candidate.fileName) {
      return `${candidate.fileName}:${Number(candidate.lineNumber) || 0}:${Number(candidate.columnNumber) || 0}`;
    }
    if (source) return `${source}:${lineno || 0}:${colno || 0}`;
    const stack = candidate && typeof candidate.stack === 'string' ? candidate.stack : '';
    const match = stack.match(/at\s+.*?([^\s()]+:\d+:\d+)\)?\s*$/m);
    return match ? match[1] : '(没有位置信息)';
  } catch {
    return '(没有位置信息)';
  }
}

function el(tag: string, cssText: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (cssText) node.style.cssText = cssText;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function rootInfo(): { children: number; ready: boolean } {
  const root = document.querySelector('#root');
  if (!root) return { children: -1, ready: false };
  return {
    children: root.childElementCount,
    ready: Boolean(root.querySelector('.soda-folia-stage') || root.querySelector('.soda-folia-loading')),
  };
}

function readyValue(): string {
  try {
    const value = document.documentElement.dataset.sodaFoliaReady;
    return value === undefined ? '(未设置)' : value;
  } catch {
    return '(读取失败)';
  }
}

/** Lists the module script tags Vite injected into this page (none = build output has no entry script). */
function moduleScriptSummary(): string {
  try {
    const scripts = document.querySelectorAll('script[type="module"]');
    const styles = document.querySelectorAll('link[rel="stylesheet"]');
    const parts: string[] = [];
    if (!scripts.length) parts.push('0 个（构建产物里没有模块脚本标签，或被注入到了注释里）');
    scripts.forEach((node, i) => {
      const script = node as HTMLScriptElement;
      parts.push(`${i + 1}. ${script.src || '(内联)'} crossorigin=${script.crossOrigin || '(无)'}`);
    });
    parts.push(`样式表 link ${styles.length} 个`);
    return parts.join(' | ');
  } catch {
    return '(读取失败)';
  }
}

function statusLines(inline: boolean, installedAt: Date): string[] {
  const info = rootInfo();
  const api = window.__sodaFoliaBoot;
  return [
    `sodaFoliaReady: ${readyValue()}`,
    `入口模块（main.tsx）: ${api && api.module ? '已开始执行' : '未执行'}`,
    `#root 子元素数: ${info.children < 0 ? '(页面里没有 #root)' : info.children}；.soda-folia-stage / .soda-folia-loading: ${info.ready ? '已出现' : '都没有'}`,
    `错误捕获器: ${inline ? 'index.html 内联脚本' : '入口模块 bootGuard.ts'}，安装于 ${installedAt.toLocaleTimeString()}`,
    `页面: ${window.location.href}`,
    `模块脚本标签: ${moduleScriptSummary()}`,
    `UA: ${navigator.userAgent}`,
  ];
}

export function installBootGuard(): SodaFoliaBootApi {
  const w = window as Window;
  const existing = w.__sodaFoliaBoot;
  if (existing && typeof existing.report === 'function') {
    // The inline script owns the panel already. This function is only reachable from the module
    // bundle, so getting here means the entry module started executing.
    existing.markModule();
    return existing;
  }

  if (!Array.isArray(w.__sodaFoliaErrors)) w.__sodaFoliaErrors = [];
  const errors = w.__sodaFoliaErrors;
  const inline = false;
  const installedAt = new Date();
  let panel: HTMLElement | null = null;
  let panelHead: HTMLElement | null = null;
  let panelBody: HTMLElement | null = null;

  function renderItem(entry: SodaFoliaErrorEntry, index: number): HTMLElement {
    const wrap = el('div', 'margin:0 0 20px;padding:0 0 16px;border-bottom:1px solid #999;');
    wrap.appendChild(el('div', 'font-weight:700;color:#b00020;font-size:19px;', `[${entry.kind}] 第 ${index} 条 · ${entry.time}`));
    if (entry.title) wrap.appendChild(el('div', 'font-weight:700;font-size:19px;', entry.title));
    wrap.appendChild(el('div', '', entry.message ? clip(entry.message, 2000) : '(没有 message)'));
    if (entry.where) wrap.appendChild(el('div', 'color:#333;', `位置: ${entry.where}`));
    if (entry.detail) wrap.appendChild(el('pre', PRE_STYLE, entry.detail));
    return wrap;
  }

  function ensurePanel(): void {
    if (panel && !panel.isConnected) panel = null;
    if (panel) return;
    panel = el('div', PANEL_STYLE);
    panel.id = 'soda-folia-error-panel';
    panel.setAttribute('data-soda-folia-panel', '1');
    panelHead = el('div', '');
    panelBody = el('div', '');
    panel.appendChild(panelHead);
    panel.appendChild(panelBody);
    try {
      document.documentElement.appendChild(panel);
    } catch {
      try {
        (document.body || document.documentElement).appendChild(panel);
      } catch {
        /* nothing more we can do */
      }
    }
  }

  function render(): void {
    ensurePanel();
    if (!panel || !panelHead || !panelBody) return;
    panelHead.textContent = '';
    // The parent overlay's exit button sits over the top-right corner; keep the title clear of it.
    panelHead.appendChild(el('div', 'font-weight:700;font-size:20px;margin:0 0 10px;padding-right:200px;', '汽水音乐 · FOLIA 可视化宿主页 · 错误面板'));
    panelHead.appendChild(el('div', '', `已记录 ${errors.length} 条，面板显示最近 ${Math.min(MAX_ITEMS, errors.length)} 条。按 Esc 可退出可视化。`));
    panelHead.appendChild(el('div', 'height:1px;background:#000;margin:12px 0 16px;'));
    // Errors first: in a 720px-high capture the status lines used to push every error below the
    // bottom edge, so the real message could not be read. The status lines follow; the panel scrolls.
    panelBody.textContent = '';
    const shown = errors.slice(-MAX_ITEMS);
    if (!shown.length) panelBody.appendChild(el('div', '', '（暂无错误记录）'));
    const first = errors.length - shown.length;
    shown.forEach((entry, i) => panelBody!.appendChild(renderItem(entry, first + i + 1)));
    panelBody.appendChild(el('div', 'height:1px;background:#000;margin:20px 0 12px;'));
    for (const line of statusLines(inline, installedAt)) panelBody.appendChild(el('div', 'color:#333;font-size:16px;', line));
  }

  function report(entry: SodaFoliaErrorEntry): void {
    try {
      entry.time = new Date().toLocaleTimeString();
      entry.kind = entry.kind || '错误';
      if (entry.replace) {
        for (let i = errors.length - 1; i >= 0; i--) {
          if (errors[i].replace === entry.replace) errors.splice(i, 1);
        }
      }
      errors.push(entry);
      render();
    } catch {
      /* the panel must never throw */
    }
  }

  function settle(): void {
    try {
      const onlyTimeout = errors.length > 0 && errors.every((entry) => entry.replace === 'startup-timeout');
      if (onlyTimeout && rootInfo().ready) {
        errors.length = 0;
        if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
        panel = null;
      }
    } catch {
      /* ignore */
    }
  }

  function onWindowError(event: string | Event, source?: string, lineno?: number, colno?: number, error?: Error): boolean {
    try {
      const messageText = typeof event === 'string' ? event : (event as ErrorEvent).message || '';
      const own = error && typeof error.message === 'string' ? `${error.name}: ${error.message}` : String(messageText);
      const where = source || (error && typeof error.stack === 'string' && error.stack)
        ? errorLocation(error, source || '', lineno || 0, colno || 0)
        : '(未知文件，可能是跨源脚本)';
      report({
        kind: '脚本错误',
        message: own,
        where,
        detail: stackDetail(error, 4),
      });
    } catch {
      /* ignore */
    }
    // Let the browser keep logging it to the console.
    return false;
  }

  function onRejection(event: PromiseRejectionEvent): void {
    try {
      const reason: unknown = event && 'reason' in event ? event.reason : event;
      const isError = reason instanceof Error;
      report({
        kind: '未处理的 Promise 拒绝',
        message: isError ? `${reason.name}: ${reason.message}` : clip(toText(reason), 2000),
        where: isError ? errorLocation(reason, '', 0, 0) : '',
        detail: isError ? stackDetail(reason, 4) : '',
      });
    } catch {
      /* ignore */
    }
  }

  function onResourceError(event: Event): void {
    try {
      const raw: unknown = event && event.target;
      if (!raw || typeof raw !== 'object' || raw === window || raw === document) return;
      const target = raw as Element;
      if (!target.tagName) return;
      const tag = String(target.tagName).toUpperCase();
      const typed = target as HTMLScriptElement;
      let url = '';
      if (tag === 'SCRIPT') url = typed.src || target.getAttribute('src') || '';
      else if (tag === 'LINK') url = (target as HTMLLinkElement).href || target.getAttribute('href') || '';
      else if (tag === 'IMG') url = (target as HTMLImageElement).src || '';
      else return;
      const titleByTag: Record<string, string> = {
        SCRIPT: '<script> 加载失败（模块脚本不会执行）',
        LINK: '<link> 加载失败（样式或 modulepreload）',
        IMG: '<img> 加载失败',
      };
      report({
        kind: '资源加载失败',
        title: titleByTag[tag],
        message: `<${tag.toLowerCase()}> ${url || '(没有 src/href)'}`,
        where: `type=${typed.type || '(无)'} crossorigin=${typed.crossOrigin || '(无)'}`,
      });
    } catch {
      /* ignore */
    }
  }

  function startupCheck(): void {
    try {
      const info = rootInfo();
      if (info.ready) return;
      const api = w.__sodaFoliaBoot;
      report({
        kind: '启动超时',
        replace: 'startup-timeout',
        title: '启动超时：根节点为空 / 模块脚本可能未执行',
        message:
          `8 秒后 #root 里既没有 .soda-folia-stage 也没有 .soda-folia-loading。sodaFoliaReady = ${readyValue()}；` +
          `入口模块（main.tsx）${api && api.module ? '已开始执行' : '未执行'}；` +
          `#root 子元素数 = ${info.children < 0 ? '(页面里没有 #root)' : info.children}。` +
          '若没有任何「脚本错误」条目，说明模块脚本本身没有跑起来（看上面有没有「资源加载失败」）。',
      });
    } catch {
      /* ignore */
    }
  }

  const api: SodaFoliaBootApi = {
    inline,
    module: true,
    errors,
    report,
    markModule: () => {
      try {
        api.module = true;
        if (panel) render();
      } catch {
        /* ignore */
      }
    },
    settle,
  };
  w.__sodaFoliaBoot = api;
  w.onerror = onWindowError;
  w.addEventListener('error', onResourceError, true);
  w.addEventListener('unhandledrejection', onRejection);
  w.setTimeout(startupCheck, STARTUP_TIMEOUT_MS);
  return api;
}

/** Reports an error React handed to a createRoot callback (not caught by the ErrorBoundary). */
export function reportRuntimeError(kind: string, error: unknown): void {
  const isError = error instanceof Error;
  installBootGuard().report({
    kind,
    message: clip(isError ? `${error.name}: ${error.message}` : toText(error), 2000),
    where: isError ? errorLocation(error, '', 0, 0) : '',
    detail: isError ? stackDetail(error, 4) : '',
  });
}

/** Reports a render error caught by SodaFoliaErrorBoundary, with React's component stack. */
export function reportReactError(error: unknown, componentStack?: string | null): void {
  const isError = error instanceof Error;
  installBootGuard().report({
    kind: 'React 渲染错误',
    message: clip(isError ? `${error.name}: ${error.message}` : toText(error), 2000),
    where: isError ? errorLocation(error, '', 0, 0) : '',
    detail: typeof componentStack === 'string' && componentStack ? firstLines(componentStack, 16) : '(React 没有给出 componentStack)',
  });
}

/** Reports that #root is still empty after render(). */
export function reportEmptyRoot(container: Element): void {
  installBootGuard().report({
    kind: 'React 根节点为空',
    title: 'React 根节点为空（渲染后被卸载）',
    message:
      `render() 之后 #root 的子元素数是 ${container.childElementCount}。React 19 在渲染抛错且没有被 ErrorBoundary 捕获时会卸载整棵树；` +
      '真正的错误应在同屏的「脚本错误」或「React 渲染错误」条目里。',
  });
}
