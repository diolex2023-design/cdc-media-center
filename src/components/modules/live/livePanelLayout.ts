export interface LivePanelLayout {
  leftWidth: number;
  rightWidth: number;
}

export const LIVE_PANEL_LAYOUT_STORAGE_KEY = 'cdc_live_panel_layout_v1';

export const LIVE_PANEL_BOUNDS = {
  minLeft: 190,
  maxLeft: 420,
  minRight: 300,
  maxRight: 560,
  minCenter: 320,
  splitterWidth: 12,
  emergencyMinLeft: 160,
  emergencyMinRight: 240,
} as const;

export const DEFAULT_LIVE_PANEL_LAYOUT: LivePanelLayout = {
  leftWidth: 248,
  rightWidth: 380,
};

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function sanitizeLivePanelLayout(raw: unknown): LivePanelLayout {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_LIVE_PANEL_LAYOUT };
  }
  const obj = raw as Record<string, unknown>;
  const rawLeft = typeof obj.leftWidth === 'number' && Number.isFinite(obj.leftWidth)
    ? obj.leftWidth
    : DEFAULT_LIVE_PANEL_LAYOUT.leftWidth;
  const rawRight = typeof obj.rightWidth === 'number' && Number.isFinite(obj.rightWidth)
    ? obj.rightWidth
    : DEFAULT_LIVE_PANEL_LAYOUT.rightWidth;

  return {
    leftWidth: clampInt(rawLeft, LIVE_PANEL_BOUNDS.minLeft, LIVE_PANEL_BOUNDS.maxLeft),
    rightWidth: clampInt(rawRight, LIVE_PANEL_BOUNDS.minRight, LIVE_PANEL_BOUNDS.maxRight),
  };
}

export function getLivePanelEffectiveLimits(
  layout: LivePanelLayout,
  containerWidth = 0
): {
  leftMin: number;
  leftMax: number;
  rightMin: number;
  rightMax: number;
} {
  const sanitized = sanitizeLivePanelLayout(layout);
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return {
      leftMin: LIVE_PANEL_BOUNDS.minLeft,
      leftMax: LIVE_PANEL_BOUNDS.maxLeft,
      rightMin: LIVE_PANEL_BOUNDS.minRight,
      rightMax: LIVE_PANEL_BOUNDS.maxRight,
    };
  }

  const available = Math.max(0, Math.round(containerWidth) - LIVE_PANEL_BOUNDS.splitterWidth * 2);
  const maxCombinedSide = available - LIVE_PANEL_BOUNDS.minCenter;
  const minCombinedNominal = LIVE_PANEL_BOUNDS.minLeft + LIVE_PANEL_BOUNDS.minRight;

  if (maxCombinedSide < minCombinedNominal) {
    const leftFloor = Math.min(
      LIVE_PANEL_BOUNDS.minLeft,
      Math.max(LIVE_PANEL_BOUNDS.emergencyMinLeft, Math.floor(available * 0.24))
    );
    const rightFloor = Math.min(
      LIVE_PANEL_BOUNDS.minRight,
      Math.max(LIVE_PANEL_BOUNDS.emergencyMinRight, Math.floor(available * 0.34))
    );
    return {
      leftMin: leftFloor,
      leftMax: Math.max(leftFloor, Math.min(LIVE_PANEL_BOUNDS.maxLeft, maxCombinedSide - rightFloor)),
      rightMin: rightFloor,
      rightMax: Math.max(rightFloor, Math.min(LIVE_PANEL_BOUNDS.maxRight, maxCombinedSide - leftFloor)),
    };
  }

  return {
    leftMin: LIVE_PANEL_BOUNDS.minLeft,
    leftMax: Math.max(
      LIVE_PANEL_BOUNDS.minLeft,
      Math.min(LIVE_PANEL_BOUNDS.maxLeft, maxCombinedSide - Math.max(LIVE_PANEL_BOUNDS.minRight, sanitized.rightWidth))
    ),
    rightMin: LIVE_PANEL_BOUNDS.minRight,
    rightMax: Math.max(
      LIVE_PANEL_BOUNDS.minRight,
      Math.min(LIVE_PANEL_BOUNDS.maxRight, maxCombinedSide - Math.max(LIVE_PANEL_BOUNDS.minLeft, sanitized.leftWidth))
    ),
  };
}

export function clampLivePanelLayout(
  layout: LivePanelLayout,
  containerWidth = 0,
  priority: 'left' | 'right' | 'balanced' = 'balanced'
): LivePanelLayout {
  let { leftWidth, rightWidth } = sanitizeLivePanelLayout(layout);

  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return { leftWidth, rightWidth };
  }

  const available = Math.max(0, Math.round(containerWidth) - LIVE_PANEL_BOUNDS.splitterWidth * 2);
  const maxCombinedSide = Math.max(0, available - LIVE_PANEL_BOUNDS.minCenter);

  if (leftWidth + rightWidth <= maxCombinedSide) {
    return { leftWidth, rightWidth };
  }

  const minCombinedNominal = LIVE_PANEL_BOUNDS.minLeft + LIVE_PANEL_BOUNDS.minRight;

  if (maxCombinedSide < minCombinedNominal) {
    const ratio = maxCombinedSide > 0 ? maxCombinedSide / minCombinedNominal : 0;
    const scaledLeft = Math.max(
      Math.min(LIVE_PANEL_BOUNDS.emergencyMinLeft, Math.floor(available * 0.35)),
      Math.round(LIVE_PANEL_BOUNDS.minLeft * ratio)
    );
    const scaledRight = Math.max(
      Math.min(LIVE_PANEL_BOUNDS.emergencyMinRight, Math.floor(available * 0.45)),
      Math.round(LIVE_PANEL_BOUNDS.minRight * ratio)
    );
    return {
      leftWidth: Math.max(120, Math.min(LIVE_PANEL_BOUNDS.maxLeft, scaledLeft)),
      rightWidth: Math.max(180, Math.min(LIVE_PANEL_BOUNDS.maxRight, scaledRight)),
    };
  }

  if (priority === 'left') {
    const maxLeft = Math.min(LIVE_PANEL_BOUNDS.maxLeft, maxCombinedSide - LIVE_PANEL_BOUNDS.minRight);
    leftWidth = clampInt(leftWidth, LIVE_PANEL_BOUNDS.minLeft, maxLeft);
    rightWidth = clampInt(
      Math.min(rightWidth, maxCombinedSide - leftWidth),
      LIVE_PANEL_BOUNDS.minRight,
      LIVE_PANEL_BOUNDS.maxRight
    );
    return { leftWidth, rightWidth };
  }

  if (priority === 'right') {
    const maxRight = Math.min(LIVE_PANEL_BOUNDS.maxRight, maxCombinedSide - LIVE_PANEL_BOUNDS.minLeft);
    rightWidth = clampInt(rightWidth, LIVE_PANEL_BOUNDS.minRight, maxRight);
    leftWidth = clampInt(
      Math.min(leftWidth, maxCombinedSide - rightWidth),
      LIVE_PANEL_BOUNDS.minLeft,
      LIVE_PANEL_BOUNDS.maxLeft
    );
    return { leftWidth, rightWidth };
  }

  // Balanced reduction across both side panels according to slack above minimums.
  const excess = leftWidth + rightWidth - maxCombinedSide;
  const leftSlack = Math.max(0, leftWidth - LIVE_PANEL_BOUNDS.minLeft);
  const rightSlack = Math.max(0, rightWidth - LIVE_PANEL_BOUNDS.minRight);
  const totalSlack = leftSlack + rightSlack;

  if (totalSlack <= 0) {
    return {
      leftWidth: LIVE_PANEL_BOUNDS.minLeft,
      rightWidth: LIVE_PANEL_BOUNDS.minRight,
    };
  }

  const leftReduction = Math.min(leftSlack, Math.round(excess * (leftSlack / totalSlack)));
  leftWidth -= leftReduction;
  const remainingExcess = leftWidth + rightWidth - maxCombinedSide;
  const rightReduction = Math.min(rightSlack, Math.max(0, remainingExcess));
  rightWidth -= rightReduction;

  const finalOverflow = leftWidth + rightWidth - maxCombinedSide;
  if (finalOverflow > 0) {
    const extraLeftDrop = Math.min(leftWidth - LIVE_PANEL_BOUNDS.minLeft, finalOverflow);
    leftWidth -= extraLeftDrop;
  }

  return { leftWidth, rightWidth };
}

export function isLivePanelLayoutModified(layout: LivePanelLayout): boolean {
  const sanitized = sanitizeLivePanelLayout(layout);
  return (
    sanitized.leftWidth !== DEFAULT_LIVE_PANEL_LAYOUT.leftWidth ||
    sanitized.rightWidth !== DEFAULT_LIVE_PANEL_LAYOUT.rightWidth
  );
}

export function loadLivePanelLayout(): LivePanelLayout {
  try {
    if (typeof localStorage === 'undefined') {
      return { ...DEFAULT_LIVE_PANEL_LAYOUT };
    }
    const raw = localStorage.getItem(LIVE_PANEL_LAYOUT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LIVE_PANEL_LAYOUT };
    return sanitizeLivePanelLayout(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_LIVE_PANEL_LAYOUT };
  }
}

export function saveLivePanelLayout(layout: LivePanelLayout): LivePanelLayout {
  const sanitized = sanitizeLivePanelLayout(layout);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LIVE_PANEL_LAYOUT_STORAGE_KEY, JSON.stringify(sanitized));
    }
  } catch {
    // ignore storage errors
  }
  return sanitized;
}

export function clearLivePanelLayout(): LivePanelLayout {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LIVE_PANEL_LAYOUT_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_LIVE_PANEL_LAYOUT };
}
