/**
 * Genera build/icon.ico sin dependencias externas.
 *
 * El icono se dibuja con supersampling (3x) y se codifica como PNG dentro de
 * un contenedor ICO multi-tamaño, que es lo que espera electron-builder en
 * Windows. Es un proceso puramente local: no descarga ni ejecuta nada.
 */
import { deflateSync } from 'node:zlib';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outputPath = path.resolve(here, '..', 'build', 'icon.ico');
const SIZES = [16, 24, 32, 48, 64, 128, 256];
const SUPERSAMPLE = 3;

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, checksum]);
}

function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row += 1) {
    raw[row * (stride + 1)] = 0;
    rgba.copy(raw, row * (stride + 1) + 1, row * stride, row * stride + stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function roundedRectDistance(x, y, left, top, right, bottom, radius) {
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  const halfWidth = (right - left) / 2;
  const halfHeight = (bottom - top) / 2;
  const dx = Math.abs(x - centerX) - (halfWidth - radius);
  const dy = Math.abs(y - centerY) - (halfHeight - radius);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - radius;
}

function blendPixel(pixels, width, x, y, color) {
  const index = (y * width + x) * 4;
  const alpha = color[3] / 255;
  const destinationAlpha = pixels[index + 3] / 255;
  const outputAlpha = alpha + destinationAlpha * (1 - alpha);
  if (outputAlpha === 0) return;
  for (let channel = 0; channel < 3; channel += 1) {
    pixels[index + channel] = Math.round(
      (color[channel] * alpha + pixels[index + channel] * destinationAlpha * (1 - alpha)) / outputAlpha,
    );
  }
  pixels[index + 3] = Math.round(outputAlpha * 255);
}

function draw(size) {
  const scale = size * SUPERSAMPLE;
  const pixels = Buffer.alloc(scale * scale * 4);

  const backdrop = [
    [0, 48, 153, 255],
    [0, 85, 204, 255],
  ];
  const folder = [
    [59, 130, 246, 255],
    [37, 99, 235, 255],
  ];

  for (let y = 0; y < scale; y += 1) {
    for (let x = 0; x < scale; x += 1) {
      const nx = (x / scale) * 100;
      const ny = (y / scale) * 100;

      if (roundedRectDistance(nx, ny, 5, 9, 95, 92, 12) <= 0) {
        const progress = (ny - 9) / 83;
        const color = [0, 1, 2].map((channel) =>
          Math.round(backdrop[0][channel] + (backdrop[1][channel] - backdrop[0][channel]) * progress));
        blendPixel(pixels, scale, x, y, [color[0], color[1], color[2], 255]);
      }
      if (roundedRectDistance(nx, ny, 5, 5, 52, 30, 9) <= 0) {
        blendPixel(pixels, scale, x, y, [96, 165, 250, 255]);
      }
      if (roundedRectDistance(nx, ny, 5, 18, 95, 92, 11) <= 0) {
        const progress = (ny - 18) / 74;
        blendPixel(pixels, scale, x, y, [
          Math.round(folder[0][0] + (folder[1][0] - folder[0][0]) * progress),
          Math.round(folder[0][1] + (folder[1][1] - folder[0][1]) * progress),
          Math.round(folder[0][2] + (folder[1][2] - folder[0][2]) * progress),
          255,
        ]);
      }
      if (roundedRectDistance(nx, ny, 30, 34, 70, 76, 4) <= 0) {
        blendPixel(pixels, scale, x, y, [255, 255, 255, 245]);
      }
      for (const line of [46, 55, 64]) {
        if (nx >= 37 && nx <= 63 && ny >= line && ny < line + 2.4) {
          blendPixel(pixels, scale, x, y, [37, 99, 235, line === 64 ? 90 : 150]);
        }
      }
    }
  }

  const output = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
        for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
          const source = ((y * SUPERSAMPLE + sy) * scale + (x * SUPERSAMPLE + sx)) * 4;
          r += pixels[source];
          g += pixels[source + 1];
          b += pixels[source + 2];
          a += pixels[source + 3];
        }
      }
      const count = SUPERSAMPLE * SUPERSAMPLE;
      const target = (y * size + x) * 4;
      output[target] = Math.round(r / count);
      output[target + 1] = Math.round(g / count);
      output[target + 2] = Math.round(b / count);
      output[target + 3] = Math.round(a / count);
    }
  }
  return output;
}

function createIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = 6 + images.length * 16;
  for (const image of images) {
    const entry = Buffer.alloc(16);
    entry[0] = image.size >= 256 ? 0 : image.size;
    entry[1] = image.size >= 256 ? 0 : image.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += image.png.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)]);
}

const images = SIZES.map((size) => ({ size, png: encodePng(size, size, draw(size)) }));
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, createIco(images));
console.log(`Icono generado: ${outputPath} (${images.length} tamaños)`);
