/**
 * positionDropdown - 下拉面板视口定位 (R29 C3 收敛)
 *
 * 原 3 份并行实现 (ui/custom-select.js / tabs/test-case/view.js / tabs/settings/view.js)
 * 算法同源 (上/下方空间四分支), 收敛为单一实现; 差异点参数化:
 * - measure: 'class' = 加 .show 类后测 offsetHeight (custom-select/test-case 行为)
 *            'display' = 临时 display:block 测量后恢复 (settings 行为)
 * - invisible: 'center' = 元素不可见时居中回退 (custom-select/test-case)
 *              'skip' = 元素不可见时直接返回, 不定位 (settings tab 未激活守卫)
 * - resetTransform: 定位后 transform 值 ('none' | '')
 *
 * 注: components/device-cascade-select.js 的 _positionDropdown 算法不同
 * (padding 80 / maxHeight 截断 / --above 类 / zIndex), 保持独立实现不并入。
 */

/**
 * @param {HTMLElement} selected - 触发元素
 * @param {HTMLElement} options - 下拉面板
 * @param {Object} [opts]
 * @param {number} [opts.gap=4] - 面板与触发器间距 px
 * @param {number} [opts.threshold=2] - 上方优先判定的空间倍数阈值
 * @param {number} [opts.fallbackWidth=200] - 不可见时兜底宽度 px
 * @param {number} [opts.fallbackHeight=200] - 测量失败时兜底高度 px
 * @param {number} [opts.minTopOffset=10] - 顶部最小偏移 px
 * @param {'center'|'skip'} [opts.invisible='center'] - 不可见时的策略
 * @param {'class'|'display'} [opts.measure='class'] - 高度测量策略
 * @param {string} [opts.resetTransform='none'] - 定位后 transform
 */
export function positionDropdown(selected, options, opts = {}) {
  const {
    gap = 4,
    threshold = 2,
    fallbackWidth = 200,
    fallbackHeight = 200,
    minTopOffset = 10,
    invisible = 'center',
    measure = 'class',
    resetTransform = 'none',
  } = opts;

  const rect = selected.getBoundingClientRect();

  if (rect.width === 0 && rect.height === 0) {
    if (invisible === 'skip') return;
    options.style.top = '50%';
    options.style.left = '50%';
    options.style.width = `${fallbackWidth}px`;
    options.style.transform = 'translate(-50%, -50%)';
    return;
  }

  let actualOptionsHeight;
  if (measure === 'display') {
    const prevDisplay = options.style.display;
    options.style.display = 'block';
    actualOptionsHeight = options.offsetHeight || fallbackHeight;
    options.style.display = prevDisplay;
  } else {
    options.classList.add('show');
    actualOptionsHeight = options.offsetHeight || fallbackHeight;
  }

  const viewportHeight = window.innerHeight;
  const spaceBelow = viewportHeight - rect.bottom - gap;
  const spaceAbove = rect.top - gap;
  const requiredSpaceBelow = actualOptionsHeight * threshold;

  let top;
  if (spaceAbove >= actualOptionsHeight && spaceBelow < requiredSpaceBelow) {
    // 上方放得下且下方空间被阈值判定为不足 → 优先向上展开
    top = rect.top - actualOptionsHeight - gap;
  } else if (spaceBelow >= actualOptionsHeight) {
    top = rect.bottom + gap;
  } else if (spaceAbove >= actualOptionsHeight) {
    top = rect.top - actualOptionsHeight - gap;
  } else {
    top = spaceBelow >= spaceAbove ? rect.bottom + gap : Math.max(minTopOffset, rect.top - actualOptionsHeight - gap);
  }

  options.style.top = `${top}px`;
  options.style.left = `${rect.left}px`;
  options.style.width = `${rect.width}px`;
  options.style.transform = resetTransform;
}
