/** 注入 Shadow DOM 的浮层助手样式（启动钮、面板、加载态与响应式规则）。 */

import { ASSISTANT_PANEL_DEFAULT_WIDTH } from "./panel-resize.js";

/** 生成 `:host` 与浮层 UI 的完整 CSS 字符串（accent / zIndex 由宿主配置）。 */
export function loaderStylesheet(accent: string, zIndex: number): string {
    return `
    :host { display: contents; pointer-events: none; color-scheme: light; --assistant-accent: ${accent}; }
    *, *::before, *::after { box-sizing: border-box; }
    .assistant-loader-launcher {
      position: fixed; right: max(24px, env(safe-area-inset-right)); bottom: max(22px, env(safe-area-inset-bottom)); z-index: ${zIndex + 1};
      display: grid; place-items: center; width: 56px; height: 56px; padding: 0;
      border: 1px solid #b9d3ff;
      border-radius: 50%; color: #1261ed; background: linear-gradient(145deg, #fff, #e8f2ff);
      box-shadow: 0 8px 24px rgb(18 97 237 / 18%); cursor: pointer;
      pointer-events: auto;
      touch-action: none; user-select: none;
      isolation: isolate;
      font: 600 14px/1.2 "Microsoft YaHei", "PingFang SC", sans-serif;
      transition: transform 180ms ease, box-shadow 180ms ease, opacity 160ms ease, visibility 0s;
    }
    .assistant-loader-launcher::before,
    .assistant-loader-launcher::after {
      content: ""; position: absolute; inset: -1px; z-index: -1;
      border: 1px solid rgb(18 97 237 / 32%); border-radius: inherit;
      background: rgb(18 97 237 / 3%); pointer-events: none; opacity: 0;
      animation: assistant-launcher-wave 3.2s ease-out infinite;
    }
    .assistant-loader-launcher::after { animation-delay: 1.6s; }
    @keyframes assistant-launcher-wave {
      0% { transform: scale(1); opacity: .5; }
      75%, 100% { transform: scale(1.5); opacity: 0; }
    }
    .assistant-loader-name {
      position: absolute; right: calc(100% + 14px); top: 50%;
      padding: 9px 13px; border: 1px solid #e5e7eb; border-radius: 9px;
      background: #fff; color: #475569; box-shadow: 0 5px 18px rgb(15 23 42 / 10%);
      font: 500 13px/20px "Segoe UI", "Microsoft YaHei", sans-serif;
      white-space: nowrap; pointer-events: none;
      opacity: 0; visibility: hidden; transform: translate(-8px, -50%);
      transition: opacity 160ms ease, transform 200ms cubic-bezier(.2,.8,.2,1), visibility 160ms ease;
    }
    .assistant-loader-launcher:hover .assistant-loader-name,
    .assistant-loader-launcher:focus-visible .assistant-loader-name {
      opacity: 1; visibility: visible; transform: translate(0, -50%);
    }
    .assistant-loader-launcher:hover { transform: translateY(-2px); box-shadow: 0 12px 30px rgb(18 97 237 / 25%); }
    .assistant-loader-launcher:active { cursor: grabbing; }
    .assistant-loader-launcher.is-dragging {
      cursor: grabbing; transform: none; transition: none;
      box-shadow: 0 12px 32px rgb(18 97 237 / 32%);
    }
    .assistant-loader-launcher.is-dragging::before,
    .assistant-loader-launcher.is-dragging::after { animation: none; opacity: 0; }
    .assistant-loader-launcher.is-dragging .assistant-loader-name { opacity: 0; visibility: hidden; }
    .assistant-loader-launcher.is-panel-open {
      opacity: 0; visibility: hidden; pointer-events: none;
      transition-delay: 0s, 0s, 0s, 160ms;
    }
    .assistant-loader-launcher:focus-visible { outline: 3px solid #1261ed; outline-offset: 4px; }
    .assistant-loader-mark {
      display: grid; place-items: center; width: 36px; height: 36px;
    }
    .assistant-loader-mark svg { width: 36px; height: 36px; }
    .assistant-loader-standalone {
      position: absolute; top: 8px; right: 52px; z-index: 5;
      display: grid; place-items: center; width: 36px; height: 36px;
      border-radius: 6px; color: #1f1f1f; text-decoration: none;
    }
    .assistant-loader-standalone svg, .assistant-loader-close svg { display: block; width: 16px; height: 16px; }
    .assistant-loader-standalone:hover { color: #1f1f1f; background: #f3f3f3; }
    .assistant-loader-standalone:focus-visible { outline: 2px solid #1677ff; outline-offset: -2px; }
    .floating-assistant-panel {
      position: fixed; right: 24px; bottom: 22px; z-index: ${zIndex};
      --assistant-panel-radius: 18px; --assistant-panel-border: 1px;
      --assistant-panel-inner-radius: calc(var(--assistant-panel-radius) - var(--assistant-panel-border));
      --assistant-panel-width: ${ASSISTANT_PANEL_DEFAULT_WIDTH}px;
      width: min(var(--assistant-panel-width), calc(100vw - 32px)); height: min(740px, calc(100vh - 44px));
      /* 内层独立裁圆角，外侧拖拽柄仍可交互。 */
      overflow: visible; border: var(--assistant-panel-border) solid rgb(15 23 42 / 12%);
      border-radius: var(--assistant-panel-radius); background: #fff;
      box-shadow: 0 12px 32px rgb(15 23 42 / 7%), 0 2px 8px rgb(15 23 42 / 4%);
      opacity: 0; visibility: hidden; pointer-events: none;
      transform: translateY(14px) scale(.97); transform-origin: right bottom;
      transition: opacity 180ms ease, transform 220ms cubic-bezier(.2,.8,.2,1), visibility 0s 220ms;
    }
    .floating-assistant-panel.is-open {
      opacity: 1; visibility: visible; pointer-events: auto; transform: translateY(0) scale(1);
      transition-delay: 0s;
    }
    .floating-assistant-panel.is-resizing {
      transition: none;
      user-select: none;
    }
    .assistant-panel-resize-handle {
      position: absolute; left: -12px; top: 14px; bottom: 14px; z-index: 4;
      width: 12px; margin: 0; padding: 0; border: 0; background: transparent;
      cursor: ew-resize; touch-action: none; pointer-events: auto;
    }
    .assistant-panel-resize-handle::after {
      content: ""; position: absolute; left: 5px; top: 50%; width: 3px; height: 56px;
      border-radius: 2px; transform: translateY(-50%);
      background: #d9d9d9;
      opacity: 0; transition: opacity 160ms ease;
    }
    .floating-assistant-panel.is-open .assistant-panel-resize-handle::after,
    .assistant-panel-resize-handle:hover::after,
    .assistant-panel-resize-handle:focus-visible::after {
      opacity: 1;
    }
    .assistant-panel-resize-handle:focus-visible {
      outline: 2px solid #bfbfbf;
      outline-offset: -2px;
    }
    .assistant-loader-frame { display: block; width: 100%; height: 100%; border: 0; border-radius: var(--assistant-panel-inner-radius); background: #fff; }
    .assistant-loader-close {
      position: absolute; top: 8px; right: 8px; z-index: 5; display: grid; place-items: center;
      width: 36px; height: 36px; padding: 0; border: 0; border-radius: 6px;
      color: #1f1f1f; background: transparent; cursor: pointer;
      font: 400 18px/1 "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif;
      transition: background 160ms ease, color 160ms ease;
    }
    .floating-assistant-panel.has-assistant-overlay .assistant-loader-close,
    .floating-assistant-panel.has-assistant-overlay .assistant-loader-standalone {
      visibility: hidden; pointer-events: none;
    }
    .assistant-loader-close:hover { color: #1f1f1f; background: #f3f3f3; }
    .assistant-loader-close:focus-visible {
      outline: 3px solid #f0b429; outline-offset: 2px;
    }
    .assistant-loader-status {
      position: absolute; inset: 0; z-index: 2; display: grid; place-items: center;
      border-radius: var(--assistant-panel-inner-radius); color: #475569; background: #fff; font: 600 14px/1.5 "Microsoft YaHei", sans-serif;
    }
    .assistant-loader-status[hidden] { display: none; }
    .assistant-loader-status.is-error { color: #a33b32; }
    @media (max-width: 640px) {
      .assistant-loader-launcher { right: max(14px, env(safe-area-inset-right)); bottom: max(14px, env(safe-area-inset-bottom)); }
      .floating-assistant-panel {
        right: 8px; bottom: 8px; width: calc(100vw - 16px); height: calc(100vh - 16px);
        --assistant-panel-radius: 14px;
      }
      .assistant-panel-resize-handle { display: none; }
    }
    @media (prefers-reduced-motion: reduce) {
      .assistant-loader-launcher, .assistant-loader-name, .floating-assistant-panel, .assistant-loader-close { transition: none; }
      .assistant-loader-launcher::before, .assistant-loader-launcher::after { animation: none; }
      .assistant-loader-launcher:hover { transform: none; }
    }
  `;
}
