/**
 * 测试执行 Tab 子 view 共享工具 (R29 C2)
 * 原 TestExecutionView 实例方法 getIconHtml/escapeHtml 与 static formatDateTime/
 * getScheduledPlanStatus 收敛于此, 7 个子 view 直接 import, 不再 per-instance 重复。
 */
import { Icons } from '../../../icons.js';
import { escapeHtml } from '../../../core/utils/html.js';

export { escapeHtml };
export { getScheduledPlanStatus } from '../../../core/utils/scheduledPlanStatus.js';

/**
 * 图标 HTML (优先全局 app 实现, 不可用时本地兜底)
 * @param {string} name
 * @param {string} [style]
 * @returns {string}
 */
export function getIconHtml(name, style = '') {
  if (window.__XKAT_APP__?.getIconHtml) {
    return window.__XKAT_APP__.getIconHtml(name, style);
  }
  if (!Icons[name]) return '';
  return `<span class="svg-icon" data-icon="${name}" style="${style}">${Icons[name]}</span>`;
}

/**
 * 日期时间格式化 (YYYY-MM-DD HH:mm)
 * @param {Date} date
 * @returns {string}
 */
export function formatDateTime(date) {
  if (!(date instanceof Date) || isNaN(date)) return '-';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
