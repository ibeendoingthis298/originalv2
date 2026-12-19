import zlib from 'node:zlib';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib';

export interface WatermarkRemovalResult {
  buffer: Buffer;
  watermarksRemoved: number;
  pagesCleaned: number;
  pagesRemoved: number;
  modified: boolean;
}

const WATERMARK_HOST_RE = /papacambridge|gceguide|dynamicpapers|bestexamhelp/i;
const WATERMARK_OPERATOR_RE =
  /papacambridge|FormXob\.pcm|gRLs0|Trace ID|Downloaded from|Licensed for hosting|0\.866025\s+0\.5\s+-0\.5\s+0\.866025/i;
const CAMBRIDGE_CONTENT_RE =
  /\b(cambridge|ucles|blank page|additional page|question|mark scheme|formulae|periodic table|total mark|turn over|instructions)\b/i;

function decodePdfStream(stream: PDFRawStream): string {
  let raw: Uint8Array = stream.contents;
  const filter = stream.dict.get(PDFName.of('Filter'));
  if (filter && filter.toString().includes('FlateDecode')) {
    try {
      raw = zlib.inflateSync(raw);
    } catch {
      // If decompression fails, keep original bytes
    }
  }
  return Buffer.from(raw).toString('latin1');
}

function findMatchingQBlockEnd(str: string, startIdx: number): number {
  let depth = 0;
  let inParen = 0;
  let escaped = false;
  let i = startIdx;

  while (i < str.length) {
    const ch = str[i];
    if (inParen > 0) {
      if (escaped) {
        escaped = false;
        i++;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        i++;
        continue;
      }
      if (ch === '(') {
        inParen++;
        i++;
        continue;
      }
      if (ch === ')') {
        inParen--;
        i++;
        continue;
      }
      i++;
      continue;
    }

    if (ch === '(') {
      inParen = 1;
      i++;
      continue;
    }

    if (
      (ch === 'q' || ch === 'Q') &&
      (i === 0 || /\s/.test(str[i - 1])) &&
      (i + 1 === str.length || /\s/.test(str[i + 1]))
    ) {
      if (ch === 'q') {
        depth++;
      } else {
        depth--;
        if (depth === 0) return i + 1;
      }
    }
    i++;
  }

  return -1;
}

function stripBtWatermarkBlocks(content: string): { text: string; count: number } {
  let count = 0;
  const updated = content.replace(/BT\b[\s\S]*?\bET/g, (btBlock) => {
    if (
      /papacambridge|Downloaded from|Licensed for hosting|re-uploading|Trace ID\\072 PC|Trace ID:\s*PC-/i.test(
        btBlock
      )
    ) {
      count++;
      return '';
    }
    return btBlock;
  });
  return { text: updated, count };
}

function isWatermarkOnlyPromoPage(textContent: string): boolean {
  const literals: string[] = [];
  const parenRegex = /\(([^()]*(?:\\.[^()]*)*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = parenRegex.exec(textContent)) !== null) {
    literals.push(match[1]);
  }
  if (literals.length === 0) return false;
  const joined = literals.join(' ');
  return WATERMARK_HOST_RE.test(joined) && !CAMBRIDGE_CONTENT_RE.test(joined);
}

export async function stripPdfWatermarks(
  input: Buffer | Uint8Array
): Promise<WatermarkRemovalResult> {
  const inputBuffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(inputBuffer, {
      updateMetadata: false,
      ignoreEncryption: true,
    });
  } catch {
    return {
      buffer: inputBuffer,
      watermarksRemoved: 0,
      pagesCleaned: 0,
      pagesRemoved: 0,
      modified: false,
    };
  }

  let watermarksRemoved = 0;
  let pagesCleaned = 0;
  let pagesRemoved = 0;

  // 1. Scrub watermark branding from PDF document metadata
  const title = doc.getTitle() || '';
  if (WATERMARK_HOST_RE.test(title)) {
    const cleanedTitle = title
      .replace(/\s*[-–|]\s*(?:PapaCambridge|GCE\s*Guide|Dynamic\s*Papers|Best\s*Exam\s*Help).*$/i, '')
      .trim();
    doc.setTitle(cleanedTitle || title.replace(WATERMARK_HOST_RE, '').trim());
    watermarksRemoved++;
  }

  const metaPairs: Array<[() => string | undefined, (val: string) => void]> = [
    [() => doc.getCreator(), (v) => doc.setCreator(v)],
    [() => doc.getAuthor(), (v) => doc.setAuthor(v)],
    [() => doc.getSubject(), (v) => doc.setSubject(v)],
    [() => doc.getProducer(), (v) => doc.setProducer(v)],
  ];
  for (const [getter, setter] of metaPairs) {
    const val = getter() || '';
    if (WATERMARK_HOST_RE.test(val)) {
      setter('');
      watermarksRemoved++;
    }
  }

  const orphanCandidateRefs = new Set<PDFRef>();
  const retainedXObjRefs = new Set<PDFRef>();
  const retainedContentRefs = new Set<PDFRef>();
  const promoPageIndices: number[] = [];

  const pages = doc.getPages();
  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx];
    let pageModified = false;
    const res = page.node.Resources();
    const watermarkXObjNames = new Set<string>(['FormXob.pcm']);

    // 2. Remove watermark Form XObjects (e.g. /FormXob.pcm)
    const xobj = res?.lookup(PDFName.of('XObject'));
    if (xobj instanceof PDFDict) {
      for (const [k, ref] of xobj.entries()) {
        const keyStr = k.asString().replace(/^\//, '');
        if (keyStr === 'FormXob.pcm') {
          xobj.delete(k);
          if (ref instanceof PDFRef) orphanCandidateRefs.add(ref);
          watermarksRemoved++;
          pageModified = true;
          continue;
        }

        const target = doc.context.lookup(ref);
        if (target instanceof PDFRawStream) {
          const decoded = decodePdfStream(target);
          if (WATERMARK_HOST_RE.test(decoded)) {
            watermarkXObjNames.add(keyStr);
            xobj.delete(k);
            if (ref instanceof PDFRef) orphanCandidateRefs.add(ref);
            watermarksRemoved++;
            pageModified = true;
            continue;
          }
        }
        if (ref instanceof PDFRef) {
          retainedXObjRefs.add(ref);
        }
      }
    }

    // 3. Remove watermark ExtGState entries (/gRLs0, /gRLs0-0, ...)
    const gs = res?.lookup(PDFName.of('ExtGState'));
    if (gs instanceof PDFDict) {
      for (const [k, ref] of gs.entries()) {
        const keyStr = k.asString().replace(/^\//, '');
        if (/^gRLs0(?:-\d+)?$/.test(keyStr)) {
          gs.delete(k);
          if (ref instanceof PDFRef) orphanCandidateRefs.add(ref);
          pageModified = true;
        }
      }
    }

    // 4. Remove clickable URI /Link annotations pointing to watermark sites
    const annots = page.node.Annots();
    if (annots instanceof PDFArray) {
      for (let ai = annots.size() - 1; ai >= 0; ai--) {
        const annot = doc.context.lookup(annots.get(ai));
        if (annot instanceof PDFDict) {
          const action = annot.lookup(PDFName.of('A'));
          if (action instanceof PDFDict) {
            const uriObj = action.get(PDFName.of('URI'));
            const uriStr = uriObj ? uriObj.toString() : '';
            if (WATERMARK_HOST_RE.test(uriStr)) {
              annots.remove(ai);
              watermarksRemoved++;
              pageModified = true;
            }
          }
        }
      }
    }

    // 5. Inspect and clean page content streams
    const rawContents = page.node.get(PDFName.of('Contents'));
    const contents = page.node.Contents();
    if (!contents || !rawContents) {
      if (pageModified) pagesCleaned++;
      continue;
    }

    const refs: PDFRef[] =
      rawContents instanceof PDFRef
        ? [rawContents]
        : rawContents instanceof PDFArray
          ? rawContents.asArray().filter((x): x is PDFRef => x instanceof PDFRef)
          : [];
    const lookupTargets = refs.length > 0 ? refs : contents instanceof PDFArray ? contents.asArray() : [contents];
    const decodedStreams: string[] = [];
    let pageHasWatermarkOps = false;

    for (const r of lookupTargets) {
      const s = doc.context.lookup(r);
      if (s instanceof PDFRawStream) {
        const str = decodePdfStream(s);
        if (WATERMARK_OPERATOR_RE.test(str)) {
          pageHasWatermarkOps = true;
        } else {
          for (const xName of watermarkXObjNames) {
            if (str.includes(`/${xName}`)) {
              pageHasWatermarkOps = true;
              break;
            }
          }
        }
        decodedStreams.push(str);
      }
    }

    if (
      pages.length > 1 &&
      (pIdx === 0 || pIdx === pages.length - 1) &&
      isWatermarkOnlyPromoPage(decodedStreams.join('\n'))
    ) {
      promoPageIndices.push(pIdx);
      watermarksRemoved++;
      continue;
    }

    if (!pageHasWatermarkOps) {
      for (const r of refs) {
        if (r instanceof PDFRef) retainedContentRefs.add(r);
      }
      if (pageModified) pagesCleaned++;
      continue;
    }

    let cleaned = decodedStreams.join('\n');

    // 5a. Strip PapaCambridge prefix FormXob block while keeping outer q/Q balanced:
    // Matches outer "q\n" followed by nested "q\n1 0 0 1 0 0 cm ... /FormXob.pcm Do ... Q"
    const prefixInnerMatch = cleaned.match(
      /^(\s*q\s+)(q\s+1\s+0\s+0\s+1\s+0\s+0\s+cm\s+BT\s+\/F1[^\n]*\s+12\s+Tf\s+14\.4\s+TL\s+ET\s+q[\s\S]*?\/FormXob\.pcm\s+Do)/
    );
    if (prefixInnerMatch) {
      const innerStart = prefixInnerMatch[1].length;
      const innerEnd = findMatchingQBlockEnd(cleaned, innerStart);
      if (innerEnd !== -1) {
        cleaned = cleaned.slice(0, innerStart) + cleaned.slice(innerEnd);
        watermarksRemoved++;
        pageModified = true;
      }
    }

    // 5b. Strip any remaining q ... /<WatermarkXObj> Do Q invocations
    for (const xName of watermarkXObjNames) {
      const escapedName = xName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const reDo = new RegExp(`q\\s+[^qQ]*?\\/${escapedName}\\s+Do\\s+Q`, 'g');
      cleaned = cleaned.replace(reDo, () => {
        watermarksRemoved++;
        pageModified = true;
        return '';
      });
    }

    // 5c. Strip PapaCambridge tail block (vector-outlined diagonal watermarks + footer rule + Trace ID)
    const tailRegex =
      /q\s+0?\.0+\s+0?\.0+\s+[\d.]+\s+[\d.]+\s+re\s+W\s+n\s+1\s+0\s+0\s+1\s+0\s+0\s+cm\s+BT\s+\/F1[^\s]*\s+12\s+Tf\s+14\.4\s+TL\s+ET\s+q\s+0?\.055\s+0?\.227\s+0?\.361\s+rg\s+\/gRLs0[^\s]*\s+gs/g;
    const rangesToRemove: Array<[number, number]> = [];
    let tailMatch: RegExpExecArray | null;
    while ((tailMatch = tailRegex.exec(cleaned)) !== null) {
      const endIdx = findMatchingQBlockEnd(cleaned, tailMatch.index);
      if (endIdx !== -1) {
        rangesToRemove.push([tailMatch.index, endIdx]);
      }
    }
    for (let ri = rangesToRemove.length - 1; ri >= 0; ri--) {
      const [sIdx, eIdx] = rangesToRemove[ri];
      const slice = cleaned.slice(sIdx, eIdx);
      if (WATERMARK_OPERATOR_RE.test(slice)) {
        cleaned = cleaned.slice(0, sIdx) + cleaned.slice(eIdx);
        watermarksRemoved++;
        pageModified = true;
      }
    }

    // 5d. Fallback: strip any remaining BT...ET text blocks containing watermark / Trace ID text
    const btStripped = stripBtWatermarkBlocks(cleaned);
    if (btStripped.count > 0) {
      cleaned = btStripped.text;
      watermarksRemoved += btStripped.count;
      pageModified = true;
    }

    if (pageModified) {
      for (const oldRef of refs) {
        if (oldRef instanceof PDFRef) {
          orphanCandidateRefs.add(oldRef);
        }
      }
      const newStream = doc.context.flateStream(Buffer.from(cleaned, 'latin1'));
      const newRef = doc.context.register(newStream);
      page.node.set(PDFName.of('Contents'), newRef);
      pagesCleaned++;
    }
  }

  for (let i = promoPageIndices.length - 1; i >= 0; i--) {
    doc.removePage(promoPageIndices[i]);
    pagesRemoved++;
  }

  // Scrub /Metadata XMP stream on document catalog if it contains watermark branding
  const metaRef = doc.catalog.get(PDFName.of('Metadata'));
  if (metaRef) {
    const metaObj = doc.context.lookup(metaRef);
    if (metaObj instanceof PDFRawStream) {
      const metaXml = decodePdfStream(metaObj);
      if (WATERMARK_HOST_RE.test(metaXml)) {
        doc.catalog.delete(PDFName.of('Metadata'));
        if (metaRef instanceof PDFRef) {
          orphanCandidateRefs.add(metaRef);
        }
        watermarksRemoved++;
      }
    }
  }

  // Collect currently active page content & XObject refs from surviving pages
  const activeRefs = new Set<PDFRef>([...retainedXObjRefs, ...retainedContentRefs]);
  for (const p of doc.getPages()) {
    const rc = p.node.get(PDFName.of('Contents'));
    if (rc instanceof PDFRef) activeRefs.add(rc);
    else if (rc instanceof PDFArray) {
      for (const item of rc.asArray()) {
        if (item instanceof PDFRef) activeRefs.add(item);
      }
    }
  }

  // Delete unreferenced watermark indirect objects so raw FormXob/ExtGState/old-Content bytes are purged
  for (const ref of orphanCandidateRefs) {
    if (!activeRefs.has(ref)) {
      try {
        doc.context.delete(ref);
      } catch {
        // Ignore if shared or already deleted
      }
    }
  }

  // Also purge any dangling unreferenced watermark streams from prior partial passes
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!activeRefs.has(ref) && obj instanceof PDFRawStream) {
      const subtype = obj.dict.get(PDFName.of('Subtype'))?.toString() || '';
      if (subtype !== '/Image') {
        const txt = decodePdfStream(obj);
        if (WATERMARK_OPERATOR_RE.test(txt)) {
          try {
            doc.context.delete(ref);
            watermarksRemoved++;
          } catch {
            // Ignore
          }
        }
      }
    }
  }

  if (watermarksRemoved === 0 && pagesCleaned === 0 && pagesRemoved === 0) {
    return {
      buffer: inputBuffer,
      watermarksRemoved: 0,
      pagesCleaned: 0,
      pagesRemoved: 0,
      modified: false,
    };
  }

  const outBytes = await doc.save({ useObjectStreams: true });
  return {
    buffer: Buffer.from(outBytes),
    watermarksRemoved,
    pagesCleaned,
    pagesRemoved,
    modified: true,
  };
}
