export type MobileSheetHeights = {
  peek: number;
  mid: number;
  full: number;
};

type ComputeMobileSheetHeightsOptions = {
  sheet: HTMLElement | null;
  peekContent: HTMLElement | null;
  layoutHeight: number;
  visualHeight: number;
  toolbarOffset: number;
  midRatio: number;
  minPeek: number;
  fallbackPeekRatio: number;
};

function parsePx(value: string) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function measurePeekHeight(sheet: HTMLElement | null, peekContent: HTMLElement | null) {
  if (!sheet || !peekContent) return 0;

  const snapClasses = ["map-sheet--peek", "map-sheet--mid", "map-sheet--full"];
  const presentSnapClasses = snapClasses.filter((className) =>
    sheet.classList.contains(className),
  );

  snapClasses.forEach((className) => sheet.classList.remove(className));
  sheet.classList.add("map-sheet--peek");

  try {
    const sheetStyle = window.getComputedStyle(sheet);
    const padding =
      parsePx(sheetStyle.paddingTop) +
      parsePx(sheetStyle.paddingBottom) +
      parsePx(sheetStyle.borderTopWidth) +
      parsePx(sheetStyle.borderBottomWidth);

    const contentHeight = Math.max(
      peekContent.scrollHeight,
      peekContent.getBoundingClientRect().height,
    );

    return Math.ceil(contentHeight + padding);
  } finally {
    sheet.classList.remove("map-sheet--peek");
    presentSnapClasses.forEach((className) => sheet.classList.add(className));
  }
}

export function computeMobileSheetHeights({
  sheet,
  peekContent,
  layoutHeight,
  visualHeight,
  toolbarOffset,
  midRatio,
  minPeek,
  fallbackPeekRatio,
}: ComputeMobileSheetHeightsOptions): MobileSheetHeights {
  const full =
    Math.min(Math.round(visualHeight * 0.86), visualHeight - 12) + toolbarOffset;
  const fallbackPeek = Math.max(minPeek, Math.round(layoutHeight * fallbackPeekRatio));
  const measuredPeek = measurePeekHeight(sheet, peekContent);
  const maxPeek = Math.max(minPeek, Math.min(Math.round(visualHeight * 0.3), full - 96));
  const peek = clamp(measuredPeek || fallbackPeek, minPeek, maxPeek);
  const mid = Math.min(
    full,
    Math.max(peek + 90, Math.round(visualHeight * midRatio) + toolbarOffset),
  );

  return { peek, mid, full };
}
