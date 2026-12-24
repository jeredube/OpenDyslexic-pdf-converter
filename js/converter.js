import { collectPaintedResources, hideTextPaint } from "./content-stream.js";
import {
  intersectionCodePoints,
  readFontCodePoints,
} from "./cmap.js";

const FONT_FILES = {
  regular: "./fonts/OpenDyslexic-Regular.otf",
  bold: "./fonts/OpenDyslexic-Bold.otf",
  italic: "./fonts/OpenDyslexic-Italic.otf",
  boldItalic: "./fonts/OpenDyslexic-BoldItalic.otf",
};

export class ConversionError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ConversionError";
    this.code = code;
  }
}

function pdfLib() {
  if (!globalThis.PDFLib) {
    throw new ConversionError("library", "The PDF writer library failed to load.");
  }
  return globalThis.PDFLib;
}

async function loadBytes(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new ConversionError("font", `Could not load ${url}.`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

function isPasswordError(error) {
  const name = error?.name || "";
  const message = String(error?.message || error || "");
  return (
    name === "PasswordException" ||
    /password/i.test(message) ||
    error?.code === 1 ||
    error?.code === 2
  );
}

function concatBytes(chunks) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function decodeStream(PDFLib, stream) {
  if (!stream) return new Uint8Array();
  try {
    return PDFLib.decodePDFRawStream(stream).decode();
  } catch {
    if (typeof stream.getContents === "function") return stream.getContents();
    return new Uint8Array();
  }
}

function lookup(PDFLib, dict, name) {
  if (!dict || typeof dict.lookup !== "function") return undefined;
  return dict.lookup(PDFLib.PDFName.of(name));
}

function collectContentStreams(PDFLib, pdfDoc, contents) {
  if (!contents) return [];
  const resolved = pdfDoc.context.lookup(contents) || contents;
  if (resolved instanceof PDFLib.PDFArray) {
    const streams = [];
    for (let i = 0; i < resolved.size(); i += 1) {
      const entry = pdfDoc.context.lookup(resolved.get(i));
      streams.push(decodeStream(PDFLib, entry));
    }
    return streams;
  }
  return [decodeStream(PDFLib, resolved)];
}

function cloneStreamWithBytes(PDFLib, pdfDoc, stream, bytes) {
  const next = pdfDoc.context.flateStream(bytes);
  if (stream?.dict && typeof stream.dict.entries === "function") {
    for (const [key, value] of stream.dict.entries()) {
      const name = key.decodeText ? key.decodeText() : String(key).replace(/^\//, "");
      if (name === "Length" || name === "Filter" || name === "DecodeParms") continue;
      next.dict.set(key, value);
    }
  }
  return next;
}

function asDict(PDFLib, pdfDoc, value) {
  if (!value) return null;
  if (value instanceof PDFLib.PDFDict) return value;
  const resolved = pdfDoc.context.lookup(value);
  return resolved instanceof PDFLib.PDFDict ? resolved : null;
}

function decodePdfName(value) {
  if (!value) return "";
  if (typeof value.decodeText === "function") return value.decodeText();
  return String(value).replace(/^\//, "");
}

function readBaseFont(PDFLib, pdfDoc, fontObj) {
  const dict = asDict(PDFLib, pdfDoc, fontObj?.dict ? fontObj : fontObj);
  const fontDict = fontObj?.dict instanceof PDFLib.PDFDict ? fontObj.dict : dict;
  if (!fontDict) return "";
  const base = lookup(PDFLib, fontDict, "BaseFont");
  if (base) return decodePdfName(base);
  const descendants = lookup(PDFLib, fontDict, "DescendantFonts");
  const list =
    descendants instanceof PDFLib.PDFArray
      ? descendants
      : pdfDoc.context.lookup(descendants);
  if (list && typeof list.get === "function" && list.size() > 0) {
    const child = pdfDoc.context.lookup(list.get(0)) || list.get(0);
    return readBaseFont(PDFLib, pdfDoc, child);
  }
  return "";
}

function fontDictFromResources(PDFLib, pdfDoc, resources) {
  const dict = asDict(PDFLib, pdfDoc, resources);
  if (!dict) return null;
  return asDict(PDFLib, pdfDoc, lookup(PDFLib, dict, "Font"));
}

function baseFontForResource(PDFLib, pdfDoc, resources, fontKey) {
  const fonts = fontDictFromResources(PDFLib, pdfDoc, resources);
  if (!fonts || !fontKey) return "";
  const entry = fonts.lookup(PDFLib.PDFName.of(fontKey));
  const resolved = entry instanceof PDFLib.PDFRef ? pdfDoc.context.lookup(entry) : entry;
  return readBaseFont(PDFLib, pdfDoc, resolved);
}

function xobjectFromResources(PDFLib, pdfDoc, resources, name) {
  const dict = asDict(PDFLib, pdfDoc, resources);
  if (!dict) return null;
  const xobjects = asDict(PDFLib, pdfDoc, lookup(PDFLib, dict, "XObject"));
  if (!xobjects) return null;
  const entry = xobjects.lookup(PDFLib.PDFName.of(name));
  return entry instanceof PDFLib.PDFRef ? pdfDoc.context.lookup(entry) : entry;
}

function isMathFont(baseFont) {
  const name = String(baseFont || "").toUpperCase();
  return /(?:^|[^A-Z])(CMMI|CMSY|CMEX|CMMIB|CMBSY|MSAM|MSBM|LASY|RSFS|STMARY|WASY)|TEX-?VECT|SYMBOL|DINGBAT/.test(
    name
  );
}

function styleFromBaseFont(baseFont) {
  const name = String(baseFont || "");
  const bold = /bold|black|heavy|demi|CMBX|CMBXTI/i.test(name);
  const italic = /italic|oblique|slant|CMTI|CMBXTI|CMSL|CMMI/i.test(name);
  if (bold && italic) return "boldItalic";
  if (bold) return "bold";
  if (italic) return "italic";
  return "regular";
}

function collectFontSequence(PDFLib, pdfDoc, resources, contentBytes, seen) {
  const sequence = [];
  const events = collectPaintedResources(contentBytes);
  for (const event of events) {
    if (event.type === "font") {
      sequence.push({
        resource: event.name,
        baseFont: baseFontForResource(PDFLib, pdfDoc, resources, event.name),
      });
      continue;
    }
    const xobject = xobjectFromResources(PDFLib, pdfDoc, resources, event.name);
    if (!xobject || seen.has(xobject)) continue;
    const subtype = lookup(PDFLib, xobject.dict, "Subtype");
    if (!subtype || subtype.toString() !== "/Form") continue;
    seen.add(xobject);
    const nestedResources = lookup(PDFLib, xobject.dict, "Resources") || resources;
    sequence.push(
      ...collectFontSequence(
        PDFLib,
        pdfDoc,
        nestedResources,
        decodeStream(PDFLib, xobject),
        seen
      )
    );
    seen.delete(xobject);
  }
  return sequence;
}

function pageContentBytes(PDFLib, pdfDoc, page) {
  const contents = page.node.Contents() || page.node.get(PDFLib.PDFName.of("Contents"));
  return concatBytes(collectContentStreams(PDFLib, pdfDoc, contents));
}

function processXObjects(PDFLib, pdfDoc, resources, seen) {
  const dict = asDict(PDFLib, pdfDoc, resources);
  if (!dict) return;
  const xobjects = lookup(PDFLib, dict, "XObject");
  const xobjectDict =
    xobjects instanceof PDFLib.PDFDict ? xobjects : pdfDoc.context.lookup(xobjects);
  if (!xobjectDict || typeof xobjectDict.entries !== "function") return;

  for (const [, value] of xobjectDict.entries()) {
    const ref = value instanceof PDFLib.PDFRef ? value : null;
    const stream = ref ? pdfDoc.context.lookup(ref) : value;
    if (!stream || seen.has(stream)) continue;
    seen.add(stream);
    const subtype = lookup(PDFLib, stream.dict, "Subtype");
    const subtypeName = subtype && subtype.toString ? subtype.toString() : "";
    if (subtypeName !== "/Form") continue;
    const nested = lookup(PDFLib, stream.dict, "Resources") || resources;
    const hidden = hideTextPaint(decodeStream(PDFLib, stream), (fontKey) =>
      isMathFont(baseFontForResource(PDFLib, pdfDoc, nested, fontKey))
    );
    const next = cloneStreamWithBytes(PDFLib, pdfDoc, stream, hidden);
    if (ref) pdfDoc.context.assign(ref, next);
    processXObjects(PDFLib, pdfDoc, nested, seen);
  }
}

function hidePageText(PDFLib, pdfDoc, page) {
  const resources = page.node.Resources();
  const contents = page.node.Contents() || page.node.get(PDFLib.PDFName.of("Contents"));
  if (contents) {
    const streams = collectContentStreams(PDFLib, pdfDoc, contents);
    const hidden = hideTextPaint(concatBytes(streams), (fontKey) =>
      isMathFont(baseFontForResource(PDFLib, pdfDoc, resources, fontKey))
    );
    const newRef = pdfDoc.context.register(pdfDoc.context.flateStream(hidden));
    page.node.set(PDFLib.PDFName.of("Contents"), newRef);
  }
  processXObjects(PDFLib, pdfDoc, resources, new Set());
}

function pageHasImage(PDFLib, pdfDoc, page) {
  const resources = page.node.Resources();
  if (!resources) return false;
  const xobjects = lookup(PDFLib, resources, "XObject");
  const xobjectDict =
    xobjects instanceof PDFLib.PDFDict ? xobjects : pdfDoc.context.lookup(xobjects);
  if (!xobjectDict || typeof xobjectDict.entries !== "function") return false;
  for (const [, value] of xobjectDict.entries()) {
    const stream = value instanceof PDFLib.PDFRef ? pdfDoc.context.lookup(value) : value;
    const subtype = lookup(PDFLib, stream?.dict, "Subtype");
    if (subtype && subtype.toString() === "/Image") return true;
  }
  return false;
}

function pickStyle(item, fontMeta) {
  const meta = fontMeta?.[item.fontName] || {};
  if (meta.baseFont) return styleFromBaseFont(meta.baseFont);
  const family = `${meta.name || ""} ${meta.loadedName || ""} ${item.fontName || ""}`.toLowerCase();
  const bold = Boolean(meta.bold || meta.black) || /bold|black|heavy|demi/.test(family);
  const italic = Boolean(meta.italic) || /italic|oblique|slant/.test(family);
  if (bold && italic) return "boldItalic";
  if (bold) return "bold";
  if (italic) return "italic";
  return "regular";
}

function mapPdfJsFonts(pdfjsLib, page, opList, fontSequence) {
  const OPS = pdfjsLib.OPS;
  const setFonts = [];
  for (let i = 0; i < opList.fnArray.length; i += 1) {
    if (opList.fnArray[i] === OPS.setFont) setFonts.push(opList.argsArray[i][0]);
  }
  const meta = {};
  const limit = Math.min(setFonts.length, fontSequence.length);
  for (let i = 0; i < limit; i += 1) {
    const fontName = setFonts[i];
    if (!fontName || meta[fontName]) continue;
    meta[fontName] = {
      baseFont: fontSequence[i].baseFont,
      resource: fontSequence[i].resource,
      keepOriginal: isMathFont(fontSequence[i].baseFont),
    };
  }
  return meta;
}

function parseFillColor(args) {
  if (!args || !args.length) return { r: 0, g: 0, b: 0 };
  if (typeof args[0] === "string" && args[0].startsWith("#") && args[0].length >= 7) {
    return {
      r: parseInt(args[0].slice(1, 3), 16) / 255,
      g: parseInt(args[0].slice(3, 5), 16) / 255,
      b: parseInt(args[0].slice(5, 7), 16) / 255,
    };
  }
  if (args.length === 1) {
    const gray = args[0] > 1 ? args[0] / 255 : args[0];
    return { r: gray, g: gray, b: gray };
  }
  if (args.length >= 3) {
    const scale = args[0] > 1 || args[1] > 1 || args[2] > 1 ? 255 : 1;
    return { r: args[0] / scale, g: args[1] / scale, b: args[2] / scale };
  }
  return { r: 0, g: 0, b: 0 };
}

async function readFontMeta(page, items) {
  await page.getOperatorList();
  const meta = {};
  const names = [...new Set(items.map((item) => item.fontName).filter(Boolean))];
  for (const name of names) {
    try {
      const font = await page.commonObjs.get(name);
      meta[name] = {
        bold: Boolean(font?.bold),
        italic: Boolean(font?.italic),
        black: Boolean(font?.black),
        name: font?.name || "",
        loadedName: font?.loadedName || "",
      };
    } catch {
      meta[name] = {};
    }
  }
  return meta;
}

async function readTextColors(pdfjsLib, page, items) {
  const OPS = pdfjsLib.OPS;
  const opList = await page.getOperatorList();
  const paints = [];
  let fill = { r: 0, g: 0, b: 0 };
  for (let i = 0; i < opList.fnArray.length; i += 1) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i];
    if (fn === OPS.setFillRGBColor || fn === OPS.setFillGray || fn === OPS.setFillCMYKColor) {
      fill = parseFillColor(args);
    } else if (
      fn === OPS.showText ||
      fn === OPS.showSpacedText ||
      fn === OPS.nextLineShowText ||
      fn === OPS.nextLineSetSpacingShowText
    ) {
      paints.push(fill);
    }
  }
  const colors = [];
  let paintIndex = 0;
  for (const item of items) {
    if (!item.str) {
      colors.push({ r: 0, g: 0, b: 0 });
      continue;
    }
    colors.push(paints[paintIndex] || { r: 0, g: 0, b: 0 });
    paintIndex += 1;
  }
  return colors;
}

function itemMetrics(item) {
  const [a, b, c, d, e, f] = item.transform;
  const fontSize = Math.hypot(a, b) || Math.hypot(c, d) || item.height || 12;
  const angle = (Math.atan2(b, a) * 180) / Math.PI;
  return { x: e, y: f, fontSize, angle, width: item.width || 0 };
}

function fitRun(font, text, fontSize, targetWidth) {
  const natural = font.widthOfTextAtSize(text, fontSize);
  if (!targetWidth || natural <= targetWidth + 0.4) {
    return { size: fontSize, squeeze: 100 };
  }

  const squeeze = (targetWidth / natural) * 100;
  if (squeeze >= 85) {
    return { size: fontSize, squeeze };
  }

  const shrunk = Math.max(fontSize * (targetWidth / natural), 1);
  return { size: shrunk, squeeze: 100 };
}

function drawFittedText(PDFLib, page, font, text, metrics, fitted, color) {
  page.setFont(font);
  const fontKey = page.fontKey;
  const encoded = font.encodeText(text);
  const radians = (metrics.angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  page.pushOperators(
    PDFLib.pushGraphicsState(),
    PDFLib.beginText(),
    PDFLib.setFillingRgbColor(color.r, color.g, color.b),
    PDFLib.setFontAndSize(fontKey, fitted.size),
    PDFLib.setCharacterSqueeze(fitted.squeeze),
    PDFLib.setTextMatrix(cos, sin, -sin, cos, metrics.x, metrics.y),
    PDFLib.showText(encoded),
    PDFLib.endText(),
    PDFLib.popGraphicsState()
  );
}

async function extractPages(pdfjsLib, bytes, PDFLib, pdfDoc) {
  const loadingTask = pdfjsLib.getDocument({
    data: bytes.slice(),
    cMapUrl: "./vendor/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "./vendor/pdfjs/standard_fonts/",
    useSystemFonts: true,
    isEvalSupported: false,
  });

  let pdf;
  try {
    pdf = await loadingTask.promise;
  } catch (error) {
    if (isPasswordError(error)) {
      throw new ConversionError(
        "encrypted",
        "This PDF is encrypted or password-protected. This converter only accepts unencrypted files."
      );
    }
    throw new ConversionError("unreadable", "This file could not be read as a PDF.");
  }

  const pages = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const textContent = await page.getTextContent({
      includeMarkedContent: false,
      disableNormalization: false,
    });
    const items = textContent.items.filter((item) => item && typeof item.str === "string");
    const opList = await page.getOperatorList();
    const pdfPage = pdfDoc.getPage(pageNumber - 1);
    const fontSequence = collectFontSequence(
      PDFLib,
      pdfDoc,
      pdfPage.node.Resources(),
      pageContentBytes(PDFLib, pdfDoc, pdfPage),
      new Set()
    );
    const mapped = mapPdfJsFonts(pdfjsLib, page, opList, fontSequence);
    const fallback = await readFontMeta(page, items);
    const fontMeta = { ...fallback, ...mapped };
    const colors = await readTextColors(pdfjsLib, page, items);
    pages.push({
      pageNumber,
      items,
      fontMeta,
      colors,
    });
  }

  return pages;
}

export async function convertPdf(file, pdfjsLib, onProgress = () => {}) {
  const PDFLib = pdfLib();
  if (!globalThis.fontkit) {
    throw new ConversionError("library", "The font library failed to load.");
  }

  onProgress("Reading the PDF…");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 5 || String.fromCharCode(...bytes.slice(0, 4)) !== "%PDF") {
    throw new ConversionError("unreadable", "Please choose a PDF file.");
  }

  let pdfDoc;
  try {
    pdfDoc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    if (error instanceof PDFLib.EncryptedPDFError || /encrypted/i.test(String(error?.message))) {
      throw new ConversionError(
        "encrypted",
        "This PDF is encrypted or password-protected. This converter only accepts unencrypted files."
      );
    }
    throw new ConversionError("unreadable", "This file could not be read as a PDF.");
  }

  const pages = await extractPages(pdfjsLib, bytes, PDFLib, pdfDoc);
  const extracted = pages.flatMap((page) => page.items.map((item) => item.str)).join("");
  const visibleText = extracted.replace(/\s+/g, "");
  const redrawText = pages
    .flatMap((page) =>
      page.items
        .filter((item) => !page.fontMeta?.[item.fontName]?.keepOriginal)
        .map((item) => item.str)
    )
    .join("");

  let hasImage = false;
  for (let i = 0; i < pdfDoc.getPageCount(); i += 1) {
    if (pageHasImage(PDFLib, pdfDoc, pdfDoc.getPage(i))) {
      hasImage = true;
      break;
    }
  }

  if (!visibleText) {
    if (hasImage) {
      throw new ConversionError(
        "scan",
        "This PDF looks like a scan or image-only file. There is no extractable text to convert."
      );
    }
    throw new ConversionError("empty", "No extractable text was found in this PDF.");
  }

  onProgress("Checking characters…");
  const fontBuffers = {
    regular: await loadBytes(FONT_FILES.regular),
    bold: await loadBytes(FONT_FILES.bold),
    italic: await loadBytes(FONT_FILES.italic),
    boldItalic: await loadBytes(FONT_FILES.boldItalic),
  };
  const supported = intersectionCodePoints(
    Object.values(fontBuffers).map((buffer) => readFontCodePoints(buffer))
  );

  const missing = [];
  for (const char of redrawText) {
    if (/\s/.test(char)) continue;
    const code = char.codePointAt(0);
    if (!supported.has(code)) missing.push(char);
  }
  if (missing.length) {
    const sample = [...new Set(missing)].slice(0, 8).join(" ");
    throw new ConversionError(
      "unsupported",
      `OpenDyslexic cannot draw some characters in this PDF: ${sample}`
    );
  }

  onProgress("Embedding OpenDyslexic…");
  pdfDoc.registerFontkit(globalThis.fontkit);
  const fonts = {
    regular: await pdfDoc.embedFont(fontBuffers.regular, { subset: false }),
    bold: await pdfDoc.embedFont(fontBuffers.bold, { subset: false }),
    italic: await pdfDoc.embedFont(fontBuffers.italic, { subset: false }),
    boldItalic: await pdfDoc.embedFont(fontBuffers.boldItalic, { subset: false }),
  };

  const pageCount = pdfDoc.getPageCount();
  for (let i = 0; i < pageCount; i += 1) {
    onProgress(`Converting page ${i + 1} of ${pageCount}…`);
    const page = pdfDoc.getPage(i);
    hidePageText(PDFLib, pdfDoc, page);

    pages[i].items.forEach((item, itemIndex) => {
      const text = item.str;
      if (!text) return;
      if (pages[i].fontMeta?.[item.fontName]?.keepOriginal) return;
      const font = fonts[pickStyle(item, pages[i].fontMeta)];
      const metrics = itemMetrics(item);
      const fitted = fitRun(font, text, metrics.fontSize, metrics.width);
      const color = pages[i].colors[itemIndex] || { r: 0, g: 0, b: 0 };
      drawFittedText(PDFLib, page, font, text, metrics, fitted, color);
    });
  }

  onProgress("Saving the converted PDF…");
  const output = await pdfDoc.save();
  const base = (file.name || "document.pdf").replace(/\.pdf$/i, "");
  return {
    bytes: output,
    filename: `${base}-opendyslexic.pdf`,
  };
}
