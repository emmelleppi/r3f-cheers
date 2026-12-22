/**
 * Backend-agnostic BMFont / MSDF typography layout engine (zero GPU dependencies).
 * Compatible with `msdf-bmfont-xml` and `msdf-atlas-gen` JSON font metrics.
 * Outputs flat TypedArrays ready for Three.js WebGPU, TypeGPU, vgpu, or native WebGPU.
 */

export interface BmFontChar {
  id: number;
  char?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  xoffset: number;
  yoffset: number;
  xadvance: number;
}

export interface BmFontKerning {
  first: number;
  second: number;
  amount: number;
}

export interface BmFontData {
  chars: BmFontChar[];
  kernings?: BmFontKerning[];
  common: {
    lineHeight: number;
    base: number;
    scaleW: number;
    scaleH: number;
  };
  info?: {
    size?: number;
    distanceRange?: number;
  };
  distanceField?: {
    fieldType?: string;
    distanceRange?: number;
  };
}

export type TextAlign = 'left' | 'center' | 'right';
export type TextAnchorY = 'top' | 'middle' | 'bottom';

export interface BmFontLayoutOptions {
  /** World-space scale per font pixel unit (or fontSize / common.lineHeight) */
  fontSize?: number;
  /** Maximum line width in world units (0 or undefined = single/explicit newline only) */
  maxWidth?: number;
  /** Line height multiplier (default 1.15) */
  lineHeight?: number;
  /** Extra tracking in em units (default 0) */
  letterSpacing?: number;
  align?: TextAlign;
  anchorY?: TextAnchorY;
  /** Flip V coordinates for bottom-up UV conventions (default true for Three.js flipY=true textures) */
  flipY?: boolean;
}

export interface BmFontLayoutResult {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array | Uint32Array;
  glyphIndices: Float32Array;
  lineIndices: Float32Array;
  glyphRatios: Float32Array;
  glyphCount: number;
  lineCount: number;
  width: number;
  height: number;
}

interface PlacedGlyph {
  ch: BmFontChar;
  x: number;
  lineIndex: number;
}

interface BuiltLine {
  glyphs: PlacedGlyph[];
  width: number;
}

export function layoutBmFontText(
  font: BmFontData,
  text: string,
  options: BmFontLayoutOptions = {}
): BmFontLayoutResult {
  const baseSize = font.info?.size ?? font.common.lineHeight;
  const fontSize = options.fontSize ?? 1;
  const scale = fontSize / Math.max(1, baseSize);
  const lineAdvance = font.common.lineHeight * scale * (options.lineHeight ?? 1.15);
  const tracking = (options.letterSpacing ?? 0) * fontSize;
  const maxWidth = options.maxWidth ?? 0;
  const align = options.align ?? 'left';
  const anchorY = options.anchorY ?? 'middle';
  const flipY = options.flipY ?? true;

  const charMap = new Map<number, BmFontChar>();
  for (let i = 0; i < font.chars.length; i++) {
    const c = font.chars[i]!;
    charMap.set(c.id, c);
  }

  const kernMap = new Map<number, number>();
  if (font.kernings) {
    for (let i = 0; i < font.kernings.length; i++) {
      const k = font.kernings[i]!;
      kernMap.set((k.first << 16) | k.second, k.amount * scale);
    }
  }

  const getKern = (prev: number, curr: number): number =>
    prev >= 0 ? (kernMap.get((prev << 16) | curr) ?? 0) : 0;

  const spaceGlyph = charMap.get(32);
  const spaceAdv = (spaceGlyph ? spaceGlyph.xadvance * scale : fontSize * 0.3) + tracking;

  const measureWord = (word: string): number => {
    let w = 0;
    let prev = -1;
    for (let i = 0; i < word.length; i++) {
      const code = word.charCodeAt(i);
      const g = charMap.get(code);
      if (!g) continue;
      w += getKern(prev, code) + g.xadvance * scale + (i > 0 ? tracking : 0);
      prev = code;
    }
    return w;
  };

  // Word-wrap paragraphs cleanly into visual lines
  const paragraphs = text.split('\n');
  const wrappedLines: string[] = [];

  for (let p = 0; p < paragraphs.length; p++) {
    const para = paragraphs[p]!;
    if (maxWidth <= 0 || para.length === 0) {
      wrappedLines.push(para);
      continue;
    }
    const words = para.split(' ');
    let currentLine = '';
    let currentWidth = 0;

    for (let w = 0; w < words.length; w++) {
      const word = words[w]!;
      const wordW = measureWord(word);
      if (currentLine.length === 0) {
        currentLine = word;
        currentWidth = wordW;
      } else if (currentWidth + spaceAdv + wordW <= maxWidth) {
        currentLine += ` ${word}`;
        currentWidth += spaceAdv + wordW;
      } else {
        wrappedLines.push(currentLine);
        currentLine = word;
        currentWidth = wordW;
      }
    }
    wrappedLines.push(currentLine);
  }

  // Place glyphs per line
  const lines: BuiltLine[] = [];
  let maxLineW = 0;
  let totalVisibleGlyphs = 0;

  for (let l = 0; l < wrappedLines.length; l++) {
    const lineStr = wrappedLines[l]!;
    const glyphs: PlacedGlyph[] = [];
    let penX = 0;
    let prev = -1;

    for (let i = 0; i < lineStr.length; i++) {
      const code = lineStr.charCodeAt(i);
      const g = charMap.get(code);
      if (!g) continue;

      penX += getKern(prev, code);
      if (g.width > 0 && g.height > 0) {
        glyphs.push({ ch: g, x: penX, lineIndex: l });
        totalVisibleGlyphs++;
      }
      penX += g.xadvance * scale + tracking;
      prev = code;
    }

    const lineW = Math.max(0, penX - (lineStr.length > 0 ? tracking : 0));
    if (lineW > maxLineW) maxLineW = lineW;
    lines.push({ glyphs, width: lineW });
  }

  const totalHeight = Math.max(lineAdvance, lines.length * lineAdvance);
  const yStart = anchorY === 'top' ? 0 : anchorY === 'bottom' ? totalHeight : totalHeight * 0.5;

  const vertCount = totalVisibleGlyphs * 4;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const glyphIndices = new Float32Array(vertCount);
  const lineIndices = new Float32Array(vertCount);
  const glyphRatios = new Float32Array(vertCount);
  const indices =
    vertCount > 65535
      ? new Uint32Array(totalVisibleGlyphs * 6)
      : new Uint16Array(totalVisibleGlyphs * 6);

  const invTexW = 1 / Math.max(1, font.common.scaleW);
  const invTexH = 1 / Math.max(1, font.common.scaleH);
  const invTotalGlyphs = totalVisibleGlyphs > 1 ? 1 / (totalVisibleGlyphs - 1) : 1;

  let glyphCursor = 0;

  for (let l = 0; l < lines.length; l++) {
    const line = lines[l]!;
    const alignOffsetX = align === 'center' ? -line.width * 0.5 : align === 'right' ? -line.width : 0;
    const baselineTopY = yStart - l * lineAdvance;

    for (let i = 0; i < line.glyphs.length; i++) {
      const item = line.glyphs[i]!;
      const g = item.ch;

      const x0 = alignOffsetX + item.x + g.xoffset * scale;
      const x1 = x0 + g.width * scale;
      const yTop = baselineTopY - g.yoffset * scale;
      const yBot = yTop - g.height * scale;

      const u0 = g.x * invTexW;
      const u1 = (g.x + g.width) * invTexW;
      const vTopRaw = g.y * invTexH;
      const vBotRaw = (g.y + g.height) * invTexH;
      const vTop = flipY ? 1 - vTopRaw : vTopRaw;
      const vBot = flipY ? 1 - vBotRaw : vBotRaw;

      const vBase = glyphCursor * 4;
      const pOff = vBase * 3;
      const uvOff = vBase * 2;
      const ratio = glyphCursor * invTotalGlyphs;

      // Quad vertices: 0=BL, 1=BR, 2=TR, 3=TL
      positions[pOff] = x0;
      positions[pOff + 1] = yBot;
      positions[pOff + 2] = 0;
      positions[pOff + 3] = x1;
      positions[pOff + 4] = yBot;
      positions[pOff + 5] = 0;
      positions[pOff + 6] = x1;
      positions[pOff + 7] = yTop;
      positions[pOff + 8] = 0;
      positions[pOff + 9] = x0;
      positions[pOff + 10] = yTop;
      positions[pOff + 11] = 0;

      uvs[uvOff] = u0;
      uvs[uvOff + 1] = vBot;
      uvs[uvOff + 2] = u1;
      uvs[uvOff + 3] = vBot;
      uvs[uvOff + 4] = u1;
      uvs[uvOff + 5] = vTop;
      uvs[uvOff + 6] = u0;
      uvs[uvOff + 7] = vTop;

      for (let k = 0; k < 4; k++) {
        glyphIndices[vBase + k] = glyphCursor;
        lineIndices[vBase + k] = item.lineIndex;
        glyphRatios[vBase + k] = ratio;
      }

      const iOff = glyphCursor * 6;
      indices[iOff] = vBase;
      indices[iOff + 1] = vBase + 1;
      indices[iOff + 2] = vBase + 2;
      indices[iOff + 3] = vBase;
      indices[iOff + 4] = vBase + 2;
      indices[iOff + 5] = vBase + 3;

      glyphCursor++;
    }
  }

  return {
    positions,
    uvs,
    indices,
    glyphIndices,
    lineIndices,
    glyphRatios,
    glyphCount: totalVisibleGlyphs,
    lineCount: lines.length,
    width: maxLineW,
    height: totalHeight,
  };
}
