export type SplitType = 'lines' | 'words' | 'chars';

export interface SplitTextOptions {
  type?: SplitType;
  /** Wrap each unit in an overflow-hidden `.ui-mask > .ui-mask__inner` pair (default true) */
  mask?: boolean;
}

export interface SplitTextResult {
  element: HTMLElement;
  /** Inner animated elements (one per line, word, or char) */
  items: HTMLElement[];
  /** Lines grouped as arrays of inner elements (for multi-line staggered reveals) */
  lines: HTMLElement[][];
  /** Restores original DOM & ARIA attributes cleanly */
  revert: () => void;
}

function createUnitSpan(text: string, mask: boolean): HTMLElement {
  if (!mask) {
    const span = document.createElement('span');
    span.className = 'ui-mask__inner';
    span.textContent = text;
    return span;
  }
  const outer = document.createElement('span');
  outer.className = 'ui-mask';
  const inner = document.createElement('span');
  inner.className = 'ui-mask__inner';
  inner.textContent = text;
  outer.appendChild(inner);
  return outer;
}

/**
 * Zero-dependency, screen-reader-accessible DOM text splitter (`lines` | `words` | `chars`).
 * Preserves full accessibility via `aria-label` on the host element and `aria-hidden="true"`
 * on visual mask spans, and measures real wrapped line breaks using layout `offsetTop`.
 */
export function splitText(element: HTMLElement, options: SplitTextOptions = {}): SplitTextResult {
  const type = options.type ?? 'lines';
  const mask = options.mask ?? true;

  const originalHtml = element.innerHTML;
  const originalAriaLabel = element.getAttribute('aria-label');
  const rawText = (element.textContent ?? '').replace(/\s+/g, ' ').trim();

  if (!rawText) {
    return { element, items: [], lines: [], revert: () => {} };
  }

  // Keep screen readers reading the full intact phrase instead of fragmented spans
  if (!originalAriaLabel) {
    element.setAttribute('aria-label', rawText);
  }

  const words = rawText.split(' ');
  const visualRoot = document.createElement('span');
  visualRoot.setAttribute('aria-hidden', 'true');
  visualRoot.className = 'ui-split-root';

  // Step 1: render words temporarily to detect exact wrapped line breaks
  const wordSpans: HTMLSpanElement[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = document.createElement('span');
    w.style.display = 'inline-block';
    w.textContent = words[i]!;
    visualRoot.appendChild(w);
    wordSpans.push(w);
    if (i < words.length - 1) {
      visualRoot.appendChild(document.createTextNode(' '));
    }
  }

  element.innerHTML = '';
  element.appendChild(visualRoot);

  // Group words into visual lines by vertical offsetTop
  const lineGroups: string[][] = [];
  let currentTop = -Infinity;
  for (let i = 0; i < wordSpans.length; i++) {
    const top = wordSpans[i]!.offsetTop;
    if (lineGroups.length === 0 || Math.abs(top - currentTop) > 2) {
      currentTop = top;
      lineGroups.push([words[i]!]);
    } else {
      lineGroups[lineGroups.length - 1]!.push(words[i]!);
    }
  }

  // Step 2: rebuild clean masked DOM for requested granularity
  visualRoot.innerHTML = '';
  const items: HTMLElement[] = [];
  const lines: HTMLElement[][] = [];

  for (let l = 0; l < lineGroups.length; l++) {
    const lineWords = lineGroups[l]!;
    const lineEl = document.createElement('span');
    lineEl.className = 'ui-split-line';
    const lineInners: HTMLElement[] = [];

    if (type === 'lines') {
      const unit = createUnitSpan(lineWords.join(' '), mask);
      lineEl.appendChild(unit);
      const inner = mask ? (unit.firstElementChild as HTMLElement) : unit;
      items.push(inner);
      lineInners.push(inner);
    } else if (type === 'words') {
      for (let w = 0; w < lineWords.length; w++) {
        const unit = createUnitSpan(lineWords[w]!, mask);
        lineEl.appendChild(unit);
        if (w < lineWords.length - 1) {
          lineEl.appendChild(document.createTextNode(' '));
        }
        const inner = mask ? (unit.firstElementChild as HTMLElement) : unit;
        items.push(inner);
        lineInners.push(inner);
      }
    } else {
      const lineStr = lineWords.join(' ');
      for (let c = 0; c < lineStr.length; c++) {
        const ch = lineStr[c]!;
        if (ch === ' ') {
          lineEl.appendChild(document.createTextNode(' '));
          continue;
        }
        const unit = createUnitSpan(ch, mask);
        lineEl.appendChild(unit);
        const inner = mask ? (unit.firstElementChild as HTMLElement) : unit;
        items.push(inner);
        lineInners.push(inner);
      }
    }

    visualRoot.appendChild(lineEl);
    lines.push(lineInners);
  }

  const revert = (): void => {
    element.innerHTML = originalHtml;
    if (originalAriaLabel === null) {
      element.removeAttribute('aria-label');
    } else {
      element.setAttribute('aria-label', originalAriaLabel);
    }
  };

  return { element, items, lines, revert };
}
