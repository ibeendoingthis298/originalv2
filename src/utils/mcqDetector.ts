import { McqOption } from '../types/vault';

export interface RawPdfToken {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectedMcqOptionPos {
  option: McqOption;
  x: number;
  y: number;
  width: number;
  height: number;
  layout: 'vertical' | 'horizontal' | 'grid';
}

export function extractRawPdfTokens(
  items: Array<{ str?: string; transform?: number[]; width?: number; height?: number }>
): RawPdfToken[] {
  const tokens: RawPdfToken[] = [];
  for (const item of items) {
    const rawStr = item.str || '';
    const trimmedStart = rawStr.trimStart();
    const str = trimmedStart.trimEnd();
    if (!str) continue;

    const transform = item.transform;
    if (!transform || transform.length < 6) continue;

    const leadingSpaces = rawStr.length - trimmedStart.length;
    const height =
      item.height && item.height > 0
        ? item.height
        : Math.hypot(transform[2], transform[3]) || Math.hypot(transform[0], transform[1]) || 11;
    // Cambridge fonts use ~2.5pt space width for 10-11pt text; never use proportional raw width which over-shifts
    const estSpaceWidth = Math.min(3.5, Math.max(1.8, height * 0.25));
    const leadShift = leadingSpaces > 0 ? leadingSpaces * estSpaceWidth : 0;

    const x = transform[4] + leadShift;
    const y = transform[5];
    const width =
      str.length === 1 && item.width && item.width > 0 && rawStr.length > 1
        ? Math.min(8.5, Math.max(6, item.width / rawStr.length))
        : item.width && item.width > 0
        ? Math.max(4, item.width * (str.length / rawStr.length))
        : Math.max(8, str.length * 6);

    tokens.push({ str, x, y, width, height });
  }
  return tokens;
}

export function detectMcqOptionsInBand(
  tokens: RawPdfToken[],
  bottomY: number,
  topY: number
): DetectedMcqOptionPos[] {
  if (tokens.length === 0) return [];

  const regionTokens = tokens.filter((t) => t.y >= bottomY - 8 && t.y <= topY + 8);
  if (regionTokens.length === 0) return [];

  const byLetter: Record<McqOption, RawPdfToken[]> = {
    A: [],
    B: [],
    C: [],
    D: [],
  };

  for (const t of regionTokens) {
    const m = t.str.match(/^([A-D])(?:\.)?(?:\s{2,}.*)?$/);
    if (m) {
      const letter = m[1] as McqOption;
      const normalizedWidth = t.str.length <= 2 ? Math.min(Math.max(t.width, 6), 10) : 8;
      byLetter[letter].push({ ...t, str: letter, width: normalizedWidth });
    }
  }

  if (
    byLetter.A.length === 0 ||
    byLetter.B.length === 0 ||
    byLetter.C.length === 0 ||
    byLetter.D.length === 0
  ) {
    return [];
  }

  // 1) Vertical option column (most common Cambridge Paper 1 layout)
  let bestVertical: {
    quad: [RawPdfToken, RawPdfToken, RawPdfToken, RawPdfToken];
    score: number;
    minX: number;
  } | null = null;

  for (const a of byLetter.A) {
    if (a.x > 360) continue;
    for (const b of byLetter.B) {
      if (a.y <= b.y + 8 || a.y - b.y > 150) continue;
      for (const c of byLetter.C) {
        if (b.y <= c.y + 8 || b.y - c.y > 150) continue;
        for (const d of byLetter.D) {
          if (c.y <= d.y + 8 || c.y - d.y > 150) continue;
          const minX = Math.min(a.x, b.x, c.x, d.x);
          const maxX = Math.max(a.x, b.x, c.x, d.x);
          const xSpread = maxX - minX;
          if (xSpread > 8) continue;

          const g1 = a.y - b.y;
          const g2 = b.y - c.y;
          const g3 = c.y - d.y;
          const gapSpread = Math.max(g1, g2, g3) - Math.min(g1, g2, g3);

          const score =
            (minX <= 110 ? 0 : minX <= 160 ? 350 : 1200) +
            xSpread * 30 +
            gapSpread * 1.5 +
            (a.y - d.y) * 0.15 +
            a.y * 0.08;
          if (!bestVertical || score < bestVertical.score) {
            bestVertical = { quad: [a, b, c, d], score, minX };
          }
        }
      }
    }
  }

  // 2) Horizontal table header row: A   B   C   D
  let bestHorizontal: {
    quad: [RawPdfToken, RawPdfToken, RawPdfToken, RawPdfToken];
    score: number;
    ySpread: number;
    xGapSpread: number;
  } | null = null;

  for (const a of byLetter.A) {
    for (const b of byLetter.B) {
      if (b.x <= a.x + 15 || Math.abs(a.y - b.y) > 6) continue;
      for (const c of byLetter.C) {
        if (c.x <= b.x + 15 || Math.abs(a.y - c.y) > 6) continue;
        for (const d of byLetter.D) {
          if (d.x <= c.x + 15 || Math.abs(a.y - d.y) > 6) continue;
          const ys = [a.y, b.y, c.y, d.y];
          const ySpread = Math.max(...ys) - Math.min(...ys);
          if (ySpread > 6) continue;
          const gx1 = b.x - a.x;
          const gx2 = c.x - b.x;
          const gx3 = d.x - c.x;
          const xGapSpread = Math.max(gx1, gx2, gx3) - Math.min(gx1, gx2, gx3);
          const score = ySpread * 30 + xGapSpread * 1.2 + (d.x - a.x) * 0.08;
          if (!bestHorizontal || score < bestHorizontal.score) {
            bestHorizontal = { quad: [a, b, c, d], score, ySpread, xGapSpread };
          }
        }
      }
    }
  }

  const preferHorizontalOverVertical =
    Boolean(bestHorizontal) &&
    (bestVertical?.minX ?? Infinity) > 105 &&
    (bestHorizontal?.ySpread ?? 99) <= 3 &&
    (bestHorizontal?.xGapSpread ?? 99) <= 24;

  const letters: McqOption[] = ['A', 'B', 'C', 'D'];

  if (bestVertical && !preferHorizontalOverVertical) {
    const colX = Math.min(...bestVertical.quad.map((tok) => tok.x));
    return bestVertical.quad.map((tok, i) => ({
      option: letters[i],
      x: colX,
      y: tok.y,
      width: tok.width,
      height: tok.height,
      layout: 'vertical' as const,
    }));
  }

  if (bestHorizontal) {
    return bestHorizontal.quad.map((tok, i) => ({
      option: letters[i],
      x: tok.x,
      y: tok.y,
      width: tok.width,
      height: tok.height,
      layout: 'horizontal' as const,
    }));
  }

  // 3) 2x2 Grid: supports row-major (A/B top, C/D bottom) and column-major (A/C top, B/D bottom)
  let bestGrid: {
    quad: [RawPdfToken, RawPdfToken, RawPdfToken, RawPdfToken];
    score: number;
  } | null = null;

  for (const a of byLetter.A) {
    for (const b of byLetter.B) {
      for (const c of byLetter.C) {
        for (const d of byLetter.D) {
          // Variant A: Row-major (A top-left, B top-right, C bottom-left, D bottom-right)
          if (
            b.x > a.x + 35 &&
            d.x > c.x + 35 &&
            a.y > c.y + 16 &&
            b.y > d.y + 16 &&
            Math.abs(a.y - b.y) <= 14 &&
            Math.abs(c.y - d.y) <= 14 &&
            Math.abs(a.x - c.x) <= 65 &&
            Math.abs(b.x - d.x) <= 65
          ) {
            const score =
              Math.abs(a.x - c.x) +
              Math.abs(b.x - d.x) +
              Math.abs(a.y - b.y) * 2 +
              Math.abs(c.y - d.y) * 2 +
              a.y * 0.05;
            if (!bestGrid || score < bestGrid.score) {
              bestGrid = { quad: [a, b, c, d], score };
            }
          }

          // Variant B: Column-major (A top-left, B bottom-left, C top-right, D bottom-right)
          if (
            c.x > a.x + 35 &&
            d.x > b.x + 35 &&
            a.y > b.y + 16 &&
            c.y > d.y + 16 &&
            Math.abs(a.y - c.y) <= 14 &&
            Math.abs(b.y - d.y) <= 14 &&
            Math.abs(a.x - b.x) <= 65 &&
            Math.abs(c.x - d.x) <= 65
          ) {
            const score =
              Math.abs(a.x - b.x) +
              Math.abs(c.x - d.x) +
              Math.abs(a.y - c.y) * 2 +
              Math.abs(b.y - d.y) * 2 +
              a.y * 0.05 +
              10;
            if (!bestGrid || score < bestGrid.score) {
              bestGrid = { quad: [a, b, c, d], score };
            }
          }
        }
      }
    }
  }

  if (bestGrid) {
    return bestGrid.quad.map((tok, i) => ({
      option: letters[i],
      x: tok.x,
      y: tok.y,
      width: tok.width,
      height: tok.height,
      layout: 'grid' as const,
    }));
  }

  return [];
}
