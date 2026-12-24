const TEXT_SHOW_OPERANDS = {
  Tj: 1,
  TJ: 1,
  "'": 1,
  '"': 3,
};

function isWhitespace(byte) {
  return (
    byte === 0x00 ||
    byte === 0x09 ||
    byte === 0x0a ||
    byte === 0x0c ||
    byte === 0x0d ||
    byte === 0x20
  );
}

function isDelimiter(byte) {
  return (
    isWhitespace(byte) ||
    byte === 0x28 ||
    byte === 0x29 ||
    byte === 0x3c ||
    byte === 0x3e ||
    byte === 0x5b ||
    byte === 0x5d ||
    byte === 0x7b ||
    byte === 0x7d ||
    byte === 0x2f ||
    byte === 0x25
  );
}

function latin1(bytes, start, end) {
  let out = "";
  for (let i = start; i < end; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

function skipWhitespaceAndComments(bytes, index) {
  const n = bytes.length;
  let i = index;
  while (i < n) {
    if (isWhitespace(bytes[i])) {
      i += 1;
      continue;
    }
    if (bytes[i] === 0x25) {
      i += 1;
      while (i < n && bytes[i] !== 0x0a && bytes[i] !== 0x0d) i += 1;
      continue;
    }
    break;
  }
  return i;
}

function readLiteralString(bytes, start) {
  let i = start + 1;
  let depth = 1;
  while (i < bytes.length && depth > 0) {
    const b = bytes[i];
    if (b === 0x5c) {
      i += 2;
      continue;
    }
    if (b === 0x28) depth += 1;
    else if (b === 0x29) depth -= 1;
    i += 1;
  }
  return i;
}

function readHexString(bytes, start) {
  let i = start + 1;
  while (i < bytes.length && bytes[i] !== 0x3e) i += 1;
  return Math.min(i + 1, bytes.length);
}

function readName(bytes, start) {
  let i = start + 1;
  while (i < bytes.length && !isDelimiter(bytes[i])) i += 1;
  return i;
}

function readNumberOrKeyword(bytes, start) {
  let i = start;
  while (i < bytes.length && !isDelimiter(bytes[i])) i += 1;
  return i;
}

function findInlineImageEnd(bytes, start) {
  let i = start;
  while (i < bytes.length) {
    if (
      bytes[i] === 0x45 &&
      bytes[i + 1] === 0x49 &&
      (i + 2 === bytes.length || isWhitespace(bytes[i + 2]) || isDelimiter(bytes[i + 2])) &&
      (i === 0 || isWhitespace(bytes[i - 1]))
    ) {
      return i + 2;
    }
    i += 1;
  }
  return bytes.length;
}

export function tokenizeContentStream(bytes) {
  const tokens = [];
  let i = 0;
  const n = bytes.length;

  while (i < n) {
    i = skipWhitespaceAndComments(bytes, i);
    if (i >= n) break;
    const start = i;
    const b = bytes[i];

    if (b === 0x28) {
      i = readLiteralString(bytes, i);
      tokens.push({ type: "string", start, end: i, value: latin1(bytes, start, i) });
      continue;
    }
    if (b === 0x3c && bytes[i + 1] === 0x3c) {
      i += 2;
      tokens.push({ type: "dict-start", start, end: i, value: "<<" });
      continue;
    }
    if (b === 0x3e && bytes[i + 1] === 0x3e) {
      i += 2;
      tokens.push({ type: "dict-end", start, end: i, value: ">>" });
      continue;
    }
    if (b === 0x3c) {
      i = readHexString(bytes, i);
      tokens.push({ type: "hex", start, end: i, value: latin1(bytes, start, i) });
      continue;
    }
    if (b === 0x5b) {
      i += 1;
      tokens.push({ type: "array-start", start, end: i, value: "[" });
      continue;
    }
    if (b === 0x5d) {
      i += 1;
      tokens.push({ type: "array-end", start, end: i, value: "]" });
      continue;
    }
    if (b === 0x2f) {
      i = readName(bytes, i);
      tokens.push({ type: "name", start, end: i, value: latin1(bytes, start, i) });
      continue;
    }

    i = readNumberOrKeyword(bytes, i);
    const value = latin1(bytes, start, i);
    const isNumber = /^[+-]?(?:\d+\.\d*|\.\d+|\d+)$/.test(value);
    tokens.push({
      type: isNumber ? "number" : "keyword",
      start,
      end: i,
      value,
    });

    if (!isNumber && value === "BI") {
      let cursor = i;
      while (cursor < n) {
        cursor = skipWhitespaceAndComments(bytes, cursor);
        if (cursor >= n) break;
        const idStart = cursor;
        cursor = readNumberOrKeyword(bytes, cursor);
        const word = latin1(bytes, idStart, cursor);
        if (word === "ID") {
          if (bytes[cursor] === 0x0d && bytes[cursor + 1] === 0x0a) cursor += 2;
          else if (isWhitespace(bytes[cursor])) cursor += 1;
          const imageEnd = findInlineImageEnd(bytes, cursor);
          tokens.push({
            type: "inline-image",
            start: i,
            end: imageEnd,
            value: latin1(bytes, i, imageEnd),
          });
          i = imageEnd;
          break;
        }
      }
    }
  }

  return tokens;
}

function operandCountFor(tokens, operatorIndex) {
  const op = tokens[operatorIndex].value;
  const needed = TEXT_SHOW_OPERANDS[op];
  if (!needed) return 0;

  let count = 0;
  let i = operatorIndex - 1;
  while (i >= 0 && count < needed) {
    const token = tokens[i];
    if (token.type === "array-end") {
      let depth = 1;
      i -= 1;
      while (i >= 0 && depth > 0) {
        if (tokens[i].type === "array-end") depth += 1;
        else if (tokens[i].type === "array-start") depth -= 1;
        i -= 1;
      }
      count += 1;
      continue;
    }
    if (
      token.type === "keyword" ||
      token.type === "array-start" ||
      token.type === "dict-start" ||
      token.type === "dict-end" ||
      token.type === "inline-image"
    ) {
      break;
    }
    count += 1;
    i -= 1;
  }
  return operatorIndex - 1 - i;
}

function resourceName(token) {
  if (!token || token.type !== "name") return "";
  return token.value.replace(/^\//, "");
}

export function collectPaintedResources(bytes) {
  const tokens = tokenizeContentStream(bytes);
  const events = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].type !== "keyword") continue;
    if (tokens[i].value === "Tf") {
      for (let j = i - 1; j >= 0; j -= 1) {
        if (tokens[j].type === "name") {
          events.push({ type: "font", name: resourceName(tokens[j]) });
          break;
        }
        if (tokens[j].type === "keyword") break;
      }
    } else if (tokens[i].value === "Do") {
      for (let j = i - 1; j >= 0; j -= 1) {
        if (tokens[j].type === "name") {
          events.push({ type: "xobject", name: resourceName(tokens[j]) });
          break;
        }
        if (tokens[j].type === "keyword") break;
      }
    }
  }
  return events;
}

export function hideTextPaint(bytes, keepFont = () => false) {
  const tokens = tokenizeContentStream(bytes);
  const drop = new Array(tokens.length).fill(false);
  let currentFont = "";

  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].type !== "keyword") continue;
    if (tokens[i].value === "Tf") {
      for (let j = i - 1; j >= 0; j -= 1) {
        if (tokens[j].type === "name") {
          currentFont = resourceName(tokens[j]);
          break;
        }
        if (tokens[j].type === "keyword") break;
      }
      continue;
    }
    if (!TEXT_SHOW_OPERANDS[tokens[i].value]) continue;
    if (keepFont(currentFont)) continue;
    const operandTokens = operandCountFor(tokens, i);
    drop[i] = true;
    for (let j = 1; j <= operandTokens; j += 1) drop[i - j] = true;
  }

  const kept = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (!drop[i]) kept.push(tokens[i]);
  }

  if (kept.length === 0) return new Uint8Array();

  const parts = [];
  for (const token of kept) {
    parts.push(token.value);
  }
  const text = parts.join("\n") + "\n";
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}
