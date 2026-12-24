function u16(view, offset) {
  return view.getUint16(offset);
}

function u32(view, offset) {
  return view.getUint32(offset);
}

function readCmapTable(buffer) {
  const view = new DataView(buffer);
  const numTables = u16(view, 4);
  let cmapOffset = -1;
  for (let i = 0; i < numTables; i += 1) {
    const rec = 12 + i * 16;
    const tag = String.fromCharCode(
      view.getUint8(rec),
      view.getUint8(rec + 1),
      view.getUint8(rec + 2),
      view.getUint8(rec + 3)
    );
    if (tag === "cmap") {
      cmapOffset = u32(view, rec + 8);
      break;
    }
  }
  if (cmapOffset < 0) throw new Error("Font is missing a cmap table.");
  return { view, cmapOffset };
}

function addFormat4(view, offset, codes) {
  const segCount = u16(view, offset + 6) / 2;
  const endCodes = offset + 14;
  const startCodes = endCodes + segCount * 2 + 2;
  for (let i = 0; i < segCount; i += 1) {
    const start = u16(view, startCodes + i * 2);
    const end = u16(view, endCodes + i * 2);
    if (start === 0xffff) continue;
    for (let cp = start; cp <= end; cp += 1) codes.add(cp);
  }
}

function addFormat12(view, offset, codes) {
  const nGroups = u32(view, offset + 12);
  for (let i = 0; i < nGroups; i += 1) {
    const rec = offset + 16 + i * 12;
    const start = u32(view, rec);
    const end = u32(view, rec + 4);
    for (let cp = start; cp <= end; cp += 1) codes.add(cp);
  }
}

export function readFontCodePoints(input) {
  const buffer =
    input instanceof ArrayBuffer
      ? input
      : input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
  const { view, cmapOffset } = readCmapTable(buffer);
  const numTables = u16(view, cmapOffset + 2);
  const codes = new Set();
  for (let i = 0; i < numTables; i += 1) {
    const rec = cmapOffset + 4 + i * 8;
    const subOffset = cmapOffset + u32(view, rec + 4);
    const format = u16(view, subOffset);
    if (format === 4) addFormat4(view, subOffset, codes);
    if (format === 12) addFormat12(view, subOffset, codes);
  }
  return codes;
}

export function unionCodePoints(sets) {
  const out = new Set();
  for (const set of sets) {
    for (const cp of set) out.add(cp);
  }
  return out;
}

export function intersectionCodePoints(sets) {
  if (!sets.length) return new Set();
  const [first, ...rest] = sets;
  const out = new Set();
  for (const cp of first) {
    if (rest.every((set) => set.has(cp))) out.add(cp);
  }
  return out;
}
