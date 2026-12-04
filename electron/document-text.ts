import { inflateRawSync, inflateSync } from 'node:zlib';

/**
 * Extracción de texto para vistas previas y búsqueda por contenido.
 *
 * Reglas de seguridad (importantes):
 * - Todo el procesamiento es en memoria y de solo lectura: nunca se escribe,
 *   mueve ni elimina nada.
 * - Los archivos se procesan con límites de tamaño, número de entradas y
 *   bytes descomprimidos para evitar bombas ZIP o consumos de memoria.
 * - No se usan parsers XML/HTML que resuelvan entidades externas (XXE).
 *   Solo se eliminan etiquetas y se decodifican entidades básicas.
 * - Una entrada corrupta o un formato no soportado se ignora; no se lanza
 *   ningún proceso externo ni se evalúa código.
 */

const MAX_ARCHIVE_ENTRIES = 2048;
const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;
const MAX_TEXT_CHARS = 200_000;
const MAX_PDF_STREAM_BYTES = 8 * 1024 * 1024;

export const DOCUMENT_PREVIEW_EXTENSIONS: readonly string[] = [
  'docx', 'xlsx', 'pptx', 'docm', 'xlsm', 'pptm',
  'odt', 'ods', 'odp', 'rtf', 'pdf',
];

export const DOCUMENT_SEARCH_EXTENSIONS: readonly string[] = [
  ...DOCUMENT_PREVIEW_EXTENSIONS,
  'txt', 'md', 'markdown', 'csv', 'log', 'ini', 'conf', 'json', 'xml',
  'yaml', 'yml', 'html', 'htm', 'css', 'js', 'jsx', 'ts', 'tsx', 'py',
  'java', 'c', 'cpp', 'h', 'cs', 'rs', 'go', 'sh', 'ps1', 'bat', 'sql',
];

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

interface ZipArchive {
  entries: Map<string, ZipEntry>;
  read(name: string): Buffer | null;
}

export interface ExtractedText {
  text: string;
  truncated: boolean;
}

function normalizeText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function limitText(value: string): ExtractedText {
  const normalized = normalizeText(value);
  if (normalized.length <= MAX_TEXT_CHARS) {
    return { text: normalized, truncated: false };
  }
  return { text: normalized.slice(0, MAX_TEXT_CHARS), truncated: true };
}

function openZip(buffer: Buffer): ZipArchive | null {
  if (buffer.length < 22) return null;
  const searchStart = Math.max(0, buffer.length - 66_000);
  let endOfCentralDirectory = -1;
  for (let offset = buffer.length - 22; offset >= searchStart; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      endOfCentralDirectory = offset;
      break;
    }
  }
  if (endOfCentralDirectory < 0) return null;

  const entryCount = buffer.readUInt16LE(endOfCentralDirectory + 10);
  const directorySize = buffer.readUInt32LE(endOfCentralDirectory + 12);
  const directoryOffset = buffer.readUInt32LE(endOfCentralDirectory + 16);
  if (entryCount === 0xffff || directoryOffset === 0xffffffff) return null;
  if (entryCount > MAX_ARCHIVE_ENTRIES) return null;
  if (directoryOffset + directorySize > buffer.length) return null;

  const entries = new Map<string, ZipEntry>();
  let offset = directoryOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > buffer.length) return null;
    if (buffer.readUInt32LE(offset) !== 0x02014b50) return null;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    if (offset + 46 + nameLength > buffer.length) return null;
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    entries.set(name, { name, method, compressedSize, uncompressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }

  let totalReadBytes = 0;
  const account = (data: Buffer): Buffer | null => {
    totalReadBytes += data.length;
    return totalReadBytes > MAX_TOTAL_BYTES ? null : data;
  };

  const read = (name: string): Buffer | null => {
    const entry = entries.get(name);
    if (!entry) return null;
    const header = entry.localOffset;
    if (header + 30 > buffer.length) return null;
    if (buffer.readUInt32LE(header) !== 0x04034b50) return null;
    const nameLength = buffer.readUInt16LE(header + 26);
    const extraLength = buffer.readUInt16LE(header + 28);
    const dataStart = header + 30 + nameLength + extraLength;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > buffer.length) return null;
    const raw = buffer.subarray(dataStart, dataEnd);
    if (entry.method === 0) {
      if (entry.uncompressedSize > MAX_ENTRY_BYTES) return null;
      return account(Buffer.from(raw));
    }
    if (entry.method === 8) {
      const limit = Math.min(
        entry.uncompressedSize > 0 ? entry.uncompressedSize : MAX_ENTRY_BYTES,
        MAX_ENTRY_BYTES,
      );
      try {
        return account(inflateRawSync(raw, { maxOutputLength: Math.max(1, limit) }));
      } catch {
        return null;
      }
    }
    return null;
  };

  return { entries, read };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(value: string): string {
  return value.replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#')) {
      const isHex = entity[1] === 'x' || entity[1] === 'X';
      const code = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function xmlToText(xml: string): string {
  return decodeEntities(
    xml
      .replace(/<\?[\s\S]*?\?>/g, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<w:tab\b[^>]*\/>/gi, '\t')
      .replace(/<w:(?:br|cr)\b[^>]*\/>/gi, '\n')
      .replace(/<a:br\b[^>]*\/>/gi, '\n')
      .replace(/<text:line-break\b[^>]*\/>/gi, '\n')
      .replace(/<\/w:tc>/gi, '\t')
      .replace(/<\/w:p>/gi, '\n')
      .replace(/<\/a:p>/gi, '\n')
      .replace(/<\/text:(?:p|h)>/gi, '\n')
      .replace(/<\/text:table-cell>/gi, '\t')
      .replace(/<\/text:table-row>/gi, '\n')
      .replace(/<[^>]*>/g, ''),
  );
}

function extractDocx(archive: ZipArchive): string {
  const names = [...archive.entries.keys()]
    .filter((name) => name === 'word/document.xml' || /^word\/(?:header|footer)\d*\.xml$/.test(name))
    .sort((first, second) => (first === 'word/document.xml' ? -1 : second === 'word/document.xml' ? 1 : first.localeCompare(second)));
  const parts: string[] = [];
  for (const name of names) {
    const data = archive.read(name);
    if (!data) continue;
    parts.push(xmlToText(data.toString('utf8')));
  }
  return parts.join('\n\n');
}

function extractPptx(archive: ZipArchive): string {
  const slides = [...archive.entries.keys()]
    .map((name) => {
      const match = /^ppt\/slides\/slide(\d+)\.xml$/.exec(name);
      return match ? { name, index: Number.parseInt(match[1], 10) } : null;
    })
    .filter((slide): slide is { name: string; index: number } => slide !== null)
    .sort((first, second) => first.index - second.index);
  const parts: string[] = [];
  for (const slide of slides) {
    const data = archive.read(slide.name);
    if (!data) continue;
    const text = xmlToText(data.toString('utf8'));
    if (text) parts.push(text);
  }
  return parts.join('\n\n');
}

function extractXlsx(archive: ZipArchive): string {
  const sharedStrings: string[] = [];
  const sharedData = archive.read('xl/sharedStrings.xml');
  if (sharedData) {
    const sharedXml = sharedData.toString('utf8');
    for (const match of sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
      sharedStrings.push(xmlToText(match[1]));
    }
  }

  const sheets = [...archive.entries.keys()]
    .map((name) => {
      const match = /^xl\/worksheets\/sheet(\d+)\.xml$/.exec(name);
      return match ? { name, index: Number.parseInt(match[1], 10) } : null;
    })
    .filter((sheet): sheet is { name: string; index: number } => sheet !== null)
    .sort((first, second) => first.index - second.index);

  const blocks: string[] = [];
  for (const sheet of sheets) {
    const data = archive.read(sheet.name);
    if (!data) continue;
    const xml = data.toString('utf8');
    const rows: string[] = [];
    for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const cellMatch of rowMatch[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attributes = cellMatch[1];
        const body = cellMatch[2];
        const typeMatch = /\bt="([^"]+)"/.exec(attributes);
        const type = typeMatch?.[1] ?? '';
        if (type === 'inlineStr') {
          const inline = /<t\b[^>]*>([\s\S]*?)<\/t>/.exec(body);
          cells.push(inline ? decodeEntities(inline[1]) : '');
          continue;
        }
        const valueMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
        if (!valueMatch) {
          cells.push('');
          continue;
        }
        const rawValue = decodeEntities(valueMatch[1]).trim();
        if (type === 's') {
          const index = Number.parseInt(rawValue, 10);
          cells.push(Number.isFinite(index) ? sharedStrings[index] ?? '' : '');
        } else {
          cells.push(rawValue);
        }
      }
      if (cells.some((cell) => cell.trim() !== '')) rows.push(cells.join('\t'));
    }
    if (rows.length) blocks.push(`Hoja ${sheet.index}\n${rows.join('\n')}`);
    if (blocks.join('\n\n').length > MAX_TEXT_CHARS) break;
  }
  return blocks.join('\n\n');
}

function extractOpenDocument(archive: ZipArchive): string {
  const data = archive.read('content.xml');
  return data ? xmlToText(data.toString('utf8')) : '';
}

const RTF_SKIP_DESTINATIONS = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'themedata',
  'datastore', 'latentstyles', 'listtable', 'listoverridetable', 'rsidtbl',
  'generator', 'xmlnstbl', 'filetbl', 'revtbl', 'pgptbl', 'header', 'footer',
  'headerl', 'headerr', 'footerl', 'footerr', 'fldinst', 'shppict', 'nonshppict',
]);

function stripRtf(value: string): string {
  let output = '';
  let depth = 0;
  let skipDepth = -1;
  let index = 0;

  while (index < value.length) {
    const character = value[index];
    if (character === '{') {
      depth += 1;
      index += 1;
      continue;
    }
    if (character === '}') {
      if (skipDepth >= depth) skipDepth = -1;
      depth = Math.max(0, depth - 1);
      index += 1;
      continue;
    }
    if (character !== '\\') {
      if (skipDepth < 0) output += character;
      index += 1;
      continue;
    }

    const next = value[index + 1];
    if (next === '\\' || next === '{' || next === '}') {
      if (skipDepth < 0) output += next;
      index += 2;
      continue;
    }
    if (next === "'") {
      const hex = value.slice(index + 2, index + 4);
      if (skipDepth < 0 && /^[0-9a-fA-F]{2}$/.test(hex)) {
        output += String.fromCharCode(Number.parseInt(hex, 16));
      }
      index += 4;
      continue;
    }
    if (next === '*') {
      if (skipDepth < 0) skipDepth = depth;
      index += 2;
      continue;
    }

    const control = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(value.slice(index));
    if (!control) {
      index += 2;
      continue;
    }
    const word = control[1].toLowerCase();
    if (skipDepth < 0) {
      if (word === 'par' || word === 'line') output += '\n';
      else if (word === 'tab') output += '\t';
      else if (word === 'u' && control[2]) {
        const code = Number.parseInt(control[2], 10);
        output += String.fromCharCode(code >= 0 ? code : code + 65536);
        if (value[index + control[0].length] === '?') index += 1;
      } else if (RTF_SKIP_DESTINATIONS.has(word)) {
        skipDepth = depth;
      }
    }
    index += control[0].length;
  }
  return output;
}

function decodePdfLiteral(token: string): string {
  const body = token.slice(1, -1);
  return body.replace(/\\([nrtbf()\\]|[0-7]{1,3}|\r?\n)/g, (match, escape: string) => {
    switch (escape) {
      case 'n': return '\n';
      case 'r': return '\r';
      case 't': return '\t';
      case 'b': return '\b';
      case 'f': return '\f';
      case '(': return '(';
      case ')': return ')';
      case '\\': return '\\';
      case '\n':
      case '\r\n':
      case '\r': return '';
      default: {
        if (/^[0-7]{1,3}$/.test(escape)) return String.fromCharCode(Number.parseInt(escape, 8));
        return match;
      }
    }
  });
}

function decodePdfHex(token: string): string {
  let hex = token.slice(1, -1).replace(/\s+/g, '');
  if (hex.length % 2 === 1) hex += '0';
  const bytes = Buffer.from(hex, 'hex');
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let result = '';
    for (let index = 2; index + 1 < bytes.length; index += 2) {
      result += String.fromCharCode((bytes[index] << 8) | bytes[index + 1]);
    }
    return result;
  }
  return bytes.toString('latin1');
}

function decodePdfToken(token: string): string {
  if (token.startsWith('<')) return decodePdfHex(token);
  return decodePdfLiteral(token);
}

function extractPdfContentText(content: string): string {
  const tokens: Array<{ start: number; end: number; text: string }> = [];

  for (const match of content.matchAll(/\[((?:[^\[\]]|\((?:\\.|[^\\()])*\))*)\]\s*TJ/g)) {
    let text = '';
    for (const part of match[1].matchAll(/\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>/g)) {
      text += decodePdfToken(part[0]);
    }
    tokens.push({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length, text });
  }

  for (const match of content.matchAll(/(\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>)\s*(?:Tj|'|")/g)) {
    tokens.push({
      start: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      text: decodePdfToken(match[1]),
    });
  }

  tokens.sort((first, second) => first.start - second.start);
  let result = '';
  let previousEnd = 0;
  for (const token of tokens) {
    const gap = content.slice(previousEnd, token.start);
    if (/(?:^|\s)(?:T[dD]|T\*|ET)(?:\s|$)/.test(gap)) result += '\n';
    result += token.text;
    previousEnd = token.end;
  }
  return result;
}

function extractPdf(buffer: Buffer): string {
  const raw = buffer.toString('latin1');
  const parts: string[] = [];
  const streamPattern = /stream(?:\r\n|\n|\r)/g;
  let match: RegExpExecArray | null;
  let processed = 0;

  while ((match = streamPattern.exec(raw)) !== null && processed < 64) {
    processed += 1;
    const dictionary = raw.slice(Math.max(0, match.index - 4000), match.index);
    const dataStart = match.index + match[0].length;
    const dataEnd = raw.indexOf('endstream', dataStart);
    if (dataEnd < 0) break;
    streamPattern.lastIndex = dataEnd + 9;
    if (/\/Subtype\s*\/Image/.test(dictionary) || /\/DCTDecode|\/JPXDecode/.test(dictionary)) continue;

    let data = buffer.subarray(dataStart, dataEnd);
    if (/\/FlateDecode/.test(dictionary)) {
      try {
        data = inflateSync(data, { maxOutputLength: MAX_PDF_STREAM_BYTES });
      } catch {
        continue;
      }
    } else if (/\/Filter/.test(dictionary)) {
      continue;
    }

    const content = data.toString('latin1');
    if (!/\b(?:BT|Tj|TJ)\b/.test(content)) continue;
    parts.push(extractPdfContentText(content));
    if (parts.join('').length > MAX_TEXT_CHARS) break;
  }
  return parts.join('\n');
}

function extractZipBased(buffer: Buffer, extension: string): string | null {
  const archive = openZip(buffer);
  if (!archive) return null;
  switch (extension) {
    case 'docx':
    case 'docm':
      return extractDocx(archive);
    case 'pptx':
    case 'pptm':
      return extractPptx(archive);
    case 'xlsx':
    case 'xlsm':
      return extractXlsx(archive);
    case 'odt':
    case 'ods':
    case 'odp':
      return extractOpenDocument(archive);
    default:
      return null;
  }
}

/**
 * Devuelve el texto legible de un documento, o null si el formato no se
 * puede interpretar. El resultado siempre está acotado a 200.000 caracteres.
 */
export function extractDocumentText(buffer: Buffer, extension: string): ExtractedText | null {
  const normalizedExtension = extension.replace(/^\./, '').toLowerCase();
  let raw: string | null = null;
  try {
    if (normalizedExtension === 'pdf') raw = extractPdf(buffer);
    else if (normalizedExtension === 'rtf') raw = stripRtf(buffer.toString('latin1'));
    else raw = extractZipBased(buffer, normalizedExtension);
  } catch {
    return null;
  }
  if (raw === null) return null;
  return limitText(raw);
}

export function isDocumentExtension(extension: string): boolean {
  return DOCUMENT_PREVIEW_EXTENSIONS.includes(extension.toLowerCase());
}

export function isContentSearchExtension(extension: string): boolean {
  return DOCUMENT_SEARCH_EXTENSIONS.includes(extension.toLowerCase());
}
