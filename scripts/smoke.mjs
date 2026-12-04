import { _electron as electron } from 'playwright-core';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { deflateSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const execFileAsync = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profilePath = await fs.mkdtemp(path.join(os.tmpdir(), 'file-workspace-smoke-'));
const fixturePath = await fs.mkdtemp(path.join(os.tmpdir(), 'file-workspace-files-'));
const artifactsPath = path.join(root, 'artifacts');
const errors = [];
const fileTemplates = [
  { kind: 'txt', label: 'Documento de texto', extension: 'txt' },
  { kind: 'docx', label: 'Documento de Word', extension: 'docx' },
  { kind: 'xlsx', label: 'Libro de Excel', extension: 'xlsx' },
  { kind: 'pptx', label: 'Presentación de PowerPoint', extension: 'pptx' },
  { kind: 'pdf', label: 'Documento PDF', extension: 'pdf' },
  { kind: 'rtf', label: 'Archivo RTF', extension: 'rtf' },
  { kind: 'csv', label: 'Archivo CSV', extension: 'csv' },
  { kind: 'html', label: 'Página web HTML', extension: 'html' },
  { kind: 'md', label: 'Documento Markdown', extension: 'md' },
  { kind: 'py', label: 'Archivo de Python', extension: 'py' },
  { kind: 'json', label: 'Archivo JSON', extension: 'json' },
];
const officeTemplateParts = {
  docx: ['[Content_Types].xml', 'word/document.xml', 'word/styles.xml'],
  xlsx: ['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/styles.xml'],
  pptx: ['[Content_Types].xml', 'ppt/presentation.xml', 'ppt/slides/slide1.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/theme/theme1.xml'],
};
let app;

async function waitForSelectedEntry(page, name) {
  await page.waitForFunction((expectedName) =>
    document.querySelector('[data-testid="file-entry"].selected')?.getAttribute('title') === expectedName,
    name);
}

async function waitForActiveWorkspace(page, name) {
  await page.waitForFunction((expectedName) => {
    const select = document.querySelector('[data-testid="workspace-select"]');
    return select?.selectedOptions?.[0]?.textContent === expectedName &&
      document.querySelectorAll('.workspace-root-row').length === 0;
  }, name);
}

async function openFolderMenu(page, position) {
  const pane = page.locator('.file-pane');
  const paneBox = await pane.boundingBox();
  if (!paneBox) throw new Error('No se encontró el panel de archivos.');
  const contentBox = await page.locator('.file-table, .file-grid').first().boundingBox().catch(() => null);
  const emptyY = contentBox
    ? Math.min(paneBox.y + paneBox.height - 8, contentBox.y + contentBox.height + 12)
    : paneBox.y + 60;
  const candidates = [
    position,
    { x: 40, y: Math.max(8, Math.round(emptyY - paneBox.y)) },
    { x: 320, y: 220 },
  ].filter(Boolean);
  for (const candidate of candidates) {
    await page.keyboard.press('Escape');
    await pane.click({ button: 'right', position: candidate });
    const menu = page.locator('.context-menu:visible').first();
    if (await menu.count() && await menu.locator('.menu-item').filter({ hasText: 'Ordenar' }).count()) {
      return menu;
    }
  }
  throw new Error('No se pudo abrir el menú contextual del fondo de la carpeta.');
}

async function chooseFolderSort(page, label) {
  const menu = await openFolderMenu(page, { x: 260, y: 340 });
  await menu.locator('.menu-item').filter({ hasText: 'Ordenar' }).hover();
  await page.locator('.context-submenu:visible .menu-item').filter({ hasText: label }).click();
}

async function openAndCloseNativeProperties(name) {
  const script = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class FileWorkspacePropertiesWindow {
    private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);
    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int maxCount);
    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
    public static string FindAndClose(string titlePart) {
        IntPtr target = IntPtr.Zero;
        string targetTitle = "";
        EnumWindows((hwnd, lParam) => {
            if (!IsWindowVisible(hwnd)) return true;
            var titleBuffer = new StringBuilder(512);
            GetWindowText(hwnd, titleBuffer, titleBuffer.Capacity);
            var title = titleBuffer.ToString();
            if (title.IndexOf(titlePart, StringComparison.OrdinalIgnoreCase) < 0) return true;
            target = hwnd;
            targetTitle = title;
            return false;
        }, IntPtr.Zero);
        if (target != IntPtr.Zero) PostMessage(target, 0x0010, IntPtr.Zero, IntPtr.Zero);
        return targetTitle;
    }
}
'@
$deadline = [DateTime]::UtcNow.AddSeconds(15)
do {
    $title = [FileWorkspacePropertiesWindow]::FindAndClose($env:FILE_WORKSPACE_PROPERTIES_NAME)
    if ($title) {
        Write-Output $title
        exit 0
    }
    Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $deadline)
`;
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      windowsHide: true,
      timeout: 25000,
      env: { ...process.env, FILE_WORKSPACE_PROPERTIES_NAME: name },
    },
  );
  const title = stdout.trim();
  if (!title.includes(name)) throw new Error(`No se encontró la ventana nativa de Propiedades para ${name}.`);
  return title;
}

async function dropShortcut(page, filePath, groupName) {
  await page.evaluate(({ targetPath, name }) => {
    const file = [...document.querySelectorAll('[data-testid="file-entry"]')]
      .find((element) => element.getAttribute('data-path') === targetPath);
    const group = [...document.querySelectorAll('.workspace-row')]
      .find((element) => element.querySelector(':scope > .workspace-row-name')?.textContent === name);
    if (!file || !group) throw new Error('No se encontraron el archivo o el grupo para arrastrar.');
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('application/x-file-workspace-paths', JSON.stringify([targetPath]));
    file.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }));
    group.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
    group.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  }, { targetPath: filePath, name: groupName });
}

async function moveShortcutToGroup(page, filePath, groupName) {
  const moved = await page.evaluate(({ targetPath, name }) => {
    const shortcut = [...document.querySelectorAll('.workspace-row')]
      .find((element) => element.getAttribute('title') === targetPath);
    const group = [...document.querySelectorAll('.workspace-row')]
      .find((element) => element.querySelector(':scope > .workspace-row-name')?.textContent === name);
    if (!shortcut || !group) throw new Error('No se encontraron el acceso directo o el subgrupo.');
    const sourceId = shortcut.getAttribute('data-workspace-node-id');
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('application/x-file-workspace-node', sourceId);
    shortcut.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }));
    group.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
    group.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
    return sourceId;
  }, { targetPath: filePath, name: groupName });

  await page.waitForFunction(({ sourceId, name }) => {
    const group = [...document.querySelectorAll('.workspace-row')]
      .find((element) => element.querySelector(':scope > .workspace-row-name')?.textContent === name);
    return Boolean(group?.querySelector(`[data-workspace-node-id="${sourceId}"]`));
  }, { sourceId: moved, name: groupName });
}

function collectShortcutPaths(nodes) {
  return nodes.flatMap((node) => node.type === 'shortcut'
    ? [node.targetPath]
    : collectShortcutPaths(node.children));
}

async function getSavedWorkspaces(page) {
  const state = await page.evaluate(() => window.electronAPI.getWorkspaceState());
  return state.workspaces;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const value of buffer) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, checksum]);
}

function createPng(width, height) {
  const pixels = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * (width * 4 + 1);
    for (let x = 0; x < width; x += 1) {
      const offset = rowOffset + 1 + (x * 4);
      const red = Math.round((x / (width - 1)) * 255);
      const green = Math.round((y / (height - 1)) * 255);
      pixels[offset] = red;
      pixels[offset + 1] = green;
      pixels[offset + 2] = 255 - red;
      pixels[offset + 3] = 255;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function createWav(seconds = 1, sampleRate = 8000) {
  const samples = Math.max(1, Math.round(seconds * sampleRate));
  const buffer = Buffer.alloc(44 + samples);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples, 40);
  buffer.fill(128, 44);
  return buffer;
}

function createStoredZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, value] of entries) {
    const nameBuffer = Buffer.from(name, 'utf8');
    const content = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
    const checksum = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuffer, content);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(content.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuffer);
    offset += 30 + nameBuffer.length + content.length;
  }
  const directory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, directory, end]);
}

function createDocxFixture(text) {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return createStoredZip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      + '</Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
      + '</Relationships>'],
    ['word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
      + `<w:p><w:r><w:t>${escaped}</w:t></w:r></w:p>`
      + '</w:body></w:document>'],
  ]);
}

function createPdfFixture(text) {
  const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const compressed = deflateSync(Buffer.from(`BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`, 'latin1'));
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const chunks = [Buffer.from('%PDF-1.4\n', 'latin1')];
  let length = chunks[0].length;
  const offsets = [];
  const push = (buffer) => {
    chunks.push(buffer);
    length += buffer.length;
  };
  for (const object of objects) {
    offsets.push(length);
    push(Buffer.from(`${offsets.length} 0 obj\n${object}\nendobj\n`, 'latin1'));
  }
  offsets.push(length);
  push(Buffer.from(`5 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'));
  push(compressed);
  push(Buffer.from('\nendstream\nendobj\n', 'latin1'));
  const startxref = length;
  push(Buffer.from([
    `xref\n0 ${offsets.length + 1}\n`,
    '0000000000 65535 f \n',
    ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${startxref}\n%%EOF\n`,
  ].join(''), 'latin1'));
  return Buffer.concat(chunks);
}

function readZipEntries(buffer) {
  let endOffset = -1;
  for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 65557); offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0) throw new Error('El archivo Office no contiene un directorio ZIP final.');
  const entryCount = buffer.readUInt16LE(endOffset + 10);
  const entries = new Map();
  let cursor = buffer.readUInt32LE(endOffset + 16);
  for (let index = 0; index < entryCount; index += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Cabecera ZIP central inválida.');
    const method = buffer.readUInt16LE(cursor + 10);
    const checksum = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`Cabecera ZIP local inválida para ${name}.`);
    if (method !== 0) throw new Error(`Método ZIP inesperado para ${name}.`);
    const dataOffset = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    const data = buffer.subarray(dataOffset, dataOffset + compressedSize);
    if (data.length !== compressedSize || data.length !== uncompressedSize) throw new Error(`Tamaño ZIP inválido para ${name}.`);
    if (crc32(data) !== checksum) throw new Error(`CRC ZIP inválido para ${name}.`);
    entries.set(name, data);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (entries.size !== entryCount) throw new Error('No se leyeron todas las entradas del archivo ZIP.');
  return entries;
}

try {
  const sourcePath = path.join(fixturePath, 'alpha.txt');
  const betaPath = path.join(fixturePath, 'beta.txt');
  const nativePropertiesPath = path.join(fixturePath, 'native-properties.txt');
  const thumbnailPath = path.join(fixturePath, 'preview.png');
  const documentPath = path.join(fixturePath, 'informe.docx');
  const pdfPath = path.join(fixturePath, 'informe.pdf');
  const brokenThumbnailPath = path.join(fixturePath, 'broken.png');
  const audioPath = path.join(fixturePath, 'tono.wav');
  const renamedBetaPath = path.join(fixturePath, 'beta-renamed.txt');
  const copiesPath = path.join(fixturePath, 'copies');
  const movedPath = path.join(fixturePath, 'moved');
  const pasteTargetPath = path.join(fixturePath, 'paste-target');
  const sessionPath = path.join(fixturePath, 'session-folder');
  const typeAheadPath = path.join(fixturePath, 'typeahead');
  await fs.writeFile(sourcePath, 'contenido de prueba', 'utf8');
  await fs.writeFile(betaPath, 'contenido beta', 'utf8');
  await fs.writeFile(nativePropertiesPath, 'propiedades nativas', 'utf8');
  await fs.writeFile(thumbnailPath, createPng(96, 64));
  await fs.writeFile(audioPath, createWav(1));
  await fs.writeFile(brokenThumbnailPath, 'imagen inválida', 'utf8');
  await fs.mkdir(copiesPath);
  await fs.mkdir(movedPath);
  await fs.mkdir(pasteTargetPath);
  await fs.mkdir(sessionPath);
  await fs.writeFile(path.join(sessionPath, 'session.txt'), 'contenido de sesión', 'utf8');
  await fs.mkdir(typeAheadPath);
  await fs.mkdir(path.join(typeAheadPath, 'target-folder'));
  await fs.writeFile(path.join(typeAheadPath, 'delta-one.txt'), 'delta uno', 'utf8');
  await fs.writeFile(path.join(typeAheadPath, 'delta-two.txt'), 'delta dos', 'utf8');
  await fs.writeFile(path.join(typeAheadPath, 'moose.txt'), 'moose', 'utf8');
  await fs.writeFile(path.join(typeAheadPath, 'mouse.txt'), 'mouse', 'utf8');
  await fs.mkdir(artifactsPath, { recursive: true });
  await fs.writeFile(path.join(profilePath, 'workspaces.json'), JSON.stringify([{
    id: 'legacy-workspace',
    type: 'workspace',
    name: 'Mi espacio',
    expanded: true,
    children: [{
      id: 'legacy-group',
      type: 'group',
      name: 'Grupo legado',
      expanded: true,
      children: [],
    }],
  }]), 'utf8');

  app = await electron.launch({
    executablePath: require('electron'),
    args: ['.', `--user-data-dir=${profilePath}`],
    cwd: root,
    env: { ...process.env, NODE_ENV: 'production' },
  });
  let page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.waitForSelector('[data-testid="app-root"]');
  await waitForActiveWorkspace(page, 'Mi espacio');
  const migratedState = await page.evaluate(() => window.electronAPI.getWorkspaceState());
  if (migratedState.version !== 2 || migratedState.activeWorkspaceId !== 'legacy-workspace') {
    throw new Error('El formato antiguo de workspaces no se migró correctamente.');
  }
  if (migratedState.workspaces[0]?.savedSearches.length !== 0 ||
      Object.keys(migratedState.workspaces[0]?.pathMetadata ?? {}).length !== 0 ||
      migratedState.workspaces[0]?.recents.length !== 0) {
    throw new Error('La migración a la versión 2 no inicializó los nuevos campos.');
  }
  if (!JSON.stringify(migratedState.workspaces[0]?.children).includes('Grupo legado')) {
    throw new Error('Los grupos del formato antiguo no se conservaron durante la migración.');
  }

  await page.getByTestId('new-workspace').click();
  await page.getByTestId('dialog-input').fill('Workspace de prueba');
  await page.getByTestId('dialog-confirm').click();
  await waitForActiveWorkspace(page, 'Workspace de prueba');
  if (await page.locator('.workspace-root-row').count() !== 0) {
    throw new Error('El nombre del workspace no debe repetirse en el árbol.');
  }
  if (await page.locator('.workspace-tree').getByText('Mi espacio', { exact: true }).count()) {
    throw new Error('El workspace anterior sigue visible en el árbol.');
  }
  if (!await page.getByTestId('workspace-select').inputValue()) {
    throw new Error('El selector no tiene un workspace activo.');
  }

  await page.getByTestId('new-group').click();
  await page.getByTestId('dialog-input').fill('Grupo de prueba');
  await page.getByTestId('dialog-confirm').click();
  await page.getByText('Grupo de prueba', { exact: true }).waitFor();
  if (await page.locator('.workspace-tree > .workspace-children > .workspace-row')
    .filter({ hasText: 'Grupo de prueba' }).count() !== 1) {
    throw new Error('Los grupos deben aparecer directamente bajo el selector.');
  }

  await page.keyboard.press('Control+l');
  await page.locator('.address-input').fill(fixturePath);
  await page.locator('.address-input').press('Enter');
  await page.getByTestId('file-entry').filter({ hasText: 'alpha.txt' }).waitFor();

  await dropShortcut(page, sessionPath, 'Grupo de prueba');
  const folderShortcut = page.locator('.workspace-row-name').filter({ hasText: /^session-folder$/ }).locator('..');
  await folderShortcut.waitFor();
  await folderShortcut.click();
  await page.waitForFunction(() => document.querySelectorAll('.browser-tab').length === 2);
  await page.locator('.browser-tab.active').filter({ hasText: 'session-folder' }).waitFor();
  await page.getByTestId('file-entry').filter({ hasText: 'session.txt' }).waitFor();
  await folderShortcut.click();
  await page.waitForTimeout(250);
  if (await page.locator('.browser-tab').count() !== 2) {
    throw new Error('El segundo clic debería reutilizar la pestaña existente.');
  }
  await page.locator('.browser-tab.active .tab-close').click();
  await page.waitForFunction(() => document.querySelectorAll('.browser-tab').length === 1);
  await folderShortcut.click({ button: 'right' });
  await page.locator('.menu-item').filter({ hasText: 'Quitar del workspace' }).click();
  await page.getByRole('button', { name: 'Quitar acceso directo', exact: true }).click();
  await folderShortcut.waitFor({ state: 'hidden' });

  await page.keyboard.press('Control+l');
  await page.locator('.address-input').fill(typeAheadPath);
  await page.locator('.address-input').press('Enter');
  await page.getByTestId('file-entry').filter({ hasText: 'delta-one.txt' }).waitFor();
  await page.keyboard.press('d');
  await waitForSelectedEntry(page, 'delta-one.txt');
  await page.keyboard.press('d');
  await waitForSelectedEntry(page, 'delta-two.txt');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('[data-testid="file-entry"].selected'));
  await page.keyboard.press('m');
  await waitForSelectedEntry(page, 'moose.txt');
  await page.keyboard.press('o');
  await waitForSelectedEntry(page, 'moose.txt');
  await page.keyboard.press('u');
  await waitForSelectedEntry(page, 'mouse.txt');
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await waitForSelectedEntry(page, 'target-folder');
  await page.keyboard.press('Enter');
  await page.getByText('Esta carpeta está vacía', { exact: true }).waitFor();

  let folderMenu = await openFolderMenu(page);
  for (const label of ['Nuevo', 'Abrir terminal', 'Mostrar en el Explorador', 'Ordenar', 'Propiedades']) {
    if (!await folderMenu.locator('.menu-item').filter({ hasText: label }).count()) {
      throw new Error(`Falta la opción ${label} en el menú contextual de la carpeta.`);
    }
  }
  if (await folderMenu.locator('.menu-item').filter({ hasText: 'Abrir terminal' }).isDisabled()) {
    throw new Error('Abrir terminal debería estar disponible dentro de una carpeta.');
  }
  if (await folderMenu.locator('.menu-item').filter({ hasText: 'Mostrar en el Explorador' }).isDisabled()) {
    throw new Error('Mostrar en el Explorador debería estar disponible dentro de una carpeta.');
  }
  if (await folderMenu.locator('.menu-item').filter({ hasText: 'Propiedades' }).isDisabled()) {
    throw new Error('Propiedades debería estar disponible dentro de una carpeta.');
  }

  folderMenu = await openFolderMenu(page);
  await folderMenu.locator('.menu-item').filter({ hasText: 'Nuevo' }).hover();
  const newSubmenu = page.locator('.context-submenu:visible');
  await newSubmenu.waitFor({ state: 'visible' });
  const submenuLayout = await newSubmenu.evaluate((element) => ({
    overflowY: getComputedStyle(element).overflowY,
    maxHeight: getComputedStyle(element).maxHeight,
  }));
  if (submenuLayout.overflowY !== 'auto' || submenuLayout.maxHeight === 'none') {
    throw new Error('El submenú Nuevo debe ser desplazable y limitarse a la ventana.');
  }
  const submenuBox = await newSubmenu.boundingBox();
  const viewport = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  if (!submenuBox || submenuBox.x < 0 || submenuBox.y < 0 || submenuBox.x + submenuBox.width > viewport.width + 1 || submenuBox.y + submenuBox.height > viewport.height + 1) {
    throw new Error(`El submenú Nuevo se sale de la ventana: ${JSON.stringify({ submenuBox, viewport })}.`);
  }
  for (const fileType of fileTemplates) {
    if (!await newSubmenu.locator('.menu-item').filter({ hasText: fileType.label }).count()) {
      throw new Error(`Falta ${fileType.label} en el submenú Nuevo.`);
    }
  }
  await page.screenshot({ path: path.join(artifactsPath, 'folder-context-menu.png') });
  await newSubmenu.locator('.menu-item').filter({ hasText: 'Carpeta' }).click();
  await page.getByTestId('dialog-input').fill('carpeta-del-menu');
  await page.getByTestId('dialog-confirm').click();
  await page.getByTestId('file-entry').filter({ hasText: 'carpeta-del-menu' }).waitFor();
  await fs.access(path.join(typeAheadPath, 'target-folder', 'carpeta-del-menu'));

  await page.getByTestId('file-entry').filter({ hasText: 'carpeta-del-menu' }).click({ button: 'right' });
  let elementMenu = page.locator('.context-menu').first();
  await elementMenu.waitFor();
  for (const label of ['Nuevo', 'Abrir terminal', 'Mostrar en el Explorador']) {
    if (!await elementMenu.locator('.menu-item').filter({ hasText: label }).count()) {
      throw new Error(`Falta ${label} en el menú contextual de una carpeta.`);
    }
  }
  if (await elementMenu.locator('.menu-item').filter({ hasText: 'Abrir terminal' }).isDisabled()) {
    throw new Error('Abrir terminal debería estar disponible en el menú contextual de una carpeta.');
  }
  if (await elementMenu.locator('.menu-item').filter({ hasText: 'Mostrar en el Explorador' }).isDisabled()) {
    throw new Error('Mostrar en el Explorador debería estar disponible en el menú contextual de una carpeta.');
  }
  await elementMenu.locator('.menu-item').filter({ hasText: 'Nuevo' }).hover();
  const folderNewSubmenu = page.locator('.context-submenu:visible');
  await folderNewSubmenu.locator('.menu-item').filter({ hasText: 'Documento de texto' }).click();
  await page.getByTestId('dialog-input').fill('archivo-en-carpeta');
  await page.getByTestId('dialog-confirm').click();
  await fs.access(path.join(typeAheadPath, 'target-folder', 'carpeta-del-menu', 'archivo-en-carpeta.txt'));
  const fileCreatedOutsideSelectedFolder = await fs.access(path.join(typeAheadPath, 'target-folder', 'archivo-en-carpeta.txt'))
    .then(() => true, () => false);
  if (fileCreatedOutsideSelectedFolder) {
    throw new Error('Nuevo desde una carpeta debería crear el archivo dentro de la carpeta seleccionada.');
  }

  folderMenu = await openFolderMenu(page);
  await folderMenu.locator('.menu-item').filter({ hasText: 'Nuevo' }).hover();
  const wordSubmenu = page.locator('.context-submenu:visible');
  await wordSubmenu.locator('.menu-item').filter({ hasText: 'Documento de Word' }).click();
  await page.getByTestId('dialog-input').fill('documento-prueba');
  await page.getByTestId('dialog-confirm').click();
  await page.getByTestId('file-entry').filter({ hasText: 'documento-prueba.docx' }).waitFor();
  const wordPath = path.join(typeAheadPath, 'target-folder', 'documento-prueba.docx');
  await fs.access(wordPath);

  await page.getByTestId('file-entry').filter({ hasText: 'documento-prueba.docx' }).click({ button: 'right' });
  elementMenu = page.locator('.context-menu').first();
  await elementMenu.waitFor();
  for (const label of ['Nuevo', 'Abrir terminal', 'Mostrar en el Explorador']) {
    if (!await elementMenu.locator('.menu-item').filter({ hasText: label }).count()) {
      throw new Error(`Falta ${label} en el menú contextual de un archivo.`);
    }
  }
  if (await elementMenu.locator('.menu-item').filter({ hasText: 'Abrir terminal' }).isDisabled()) {
    throw new Error('Abrir terminal debería estar disponible en el menú contextual de un archivo.');
  }
  if (await elementMenu.locator('.menu-item').filter({ hasText: 'Mostrar en el Explorador' }).isDisabled()) {
    throw new Error('Mostrar en el Explorador debería estar disponible en el menú contextual de un archivo.');
  }
  await page.screenshot({ path: path.join(artifactsPath, 'file-context-menu.png') });
  await elementMenu.locator('.menu-item').filter({ hasText: 'Nuevo' }).hover();
  const fileNewSubmenu = page.locator('.context-submenu:visible');
  await fileNewSubmenu.locator('.menu-item').filter({ hasText: 'Documento de texto' }).click();
  await page.getByTestId('dialog-input').fill('junto-al-word');
  await page.getByTestId('dialog-confirm').click();
  await page.getByTestId('file-entry').filter({ hasText: 'junto-al-word.txt' }).waitFor();
  await fs.access(path.join(typeAheadPath, 'target-folder', 'junto-al-word.txt'));

  folderMenu = await openFolderMenu(page);
  await folderMenu.locator('.menu-item').filter({ hasText: 'Nuevo' }).hover();
  const jsonSubmenu = page.locator('.context-submenu:visible');
  await jsonSubmenu.locator('.menu-item').filter({ hasText: 'Archivo JSON' }).click();
  await page.getByTestId('dialog-input').fill('datos-prueba');
  await page.getByTestId('dialog-confirm').click();
  await page.getByTestId('file-entry').filter({ hasText: 'datos-prueba.json' }).waitFor();
  const jsonPath = path.join(typeAheadPath, 'target-folder', 'datos-prueba.json');
  await fs.access(jsonPath);

  const duplicateMessage = await page.evaluate(async (parentPath) => {
    try {
      await window.electronAPI.createFile(parentPath, 'documento-prueba', 'docx');
      return '';
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, path.join(typeAheadPath, 'target-folder'));
  if (!duplicateMessage.includes('Ya existe')) {
    throw new Error('La creación de archivos debe rechazar nombres existentes sin sobrescribirlos.');
  }

  const createdPaths = await page.evaluate(async ({ parentPath, templates }) => {
    const paths = {};
    for (const template of templates) {
      paths[template.kind] = await window.electronAPI.createFile(parentPath, `plantilla-${template.kind}`, template.kind);
    }
    return paths;
  }, {
    parentPath: path.join(typeAheadPath, 'target-folder'),
    templates: fileTemplates.filter((fileType) => !['docx', 'json'].includes(fileType.kind)),
  });

  const generatedFiles = [
    { kind: 'docx', path: wordPath },
    { kind: 'json', path: jsonPath },
    ...fileTemplates
      .filter((fileType) => !['docx', 'json'].includes(fileType.kind))
      .map((fileType) => ({ kind: fileType.kind, path: createdPaths[fileType.kind] })),
  ];
  for (const generated of generatedFiles) {
    const content = await fs.readFile(generated.path);
    const requiredParts = officeTemplateParts[generated.kind];
    if (requiredParts) {
      const entries = readZipEntries(content);
      for (const partName of requiredParts) {
        if (!entries.has(partName)) throw new Error(`La plantilla ${generated.kind} no contiene ${partName}.`);
      }
      continue;
    }
    const text = content.toString('utf8');
    if (generated.kind === 'txt' && content.length !== 0) throw new Error('La plantilla de texto no está vacía.');
    if (generated.kind === 'pdf' && (!text.startsWith('%PDF-') || !text.includes('startxref') || !text.endsWith('%%EOF\n'))) {
      throw new Error('La plantilla PDF no tiene una estructura válida.');
    }
    if (generated.kind === 'rtf' && !text.startsWith('{\\rtf1')) throw new Error('La plantilla RTF no tiene un encabezado válido.');
    if (generated.kind === 'csv' && !text.includes('Columna 1,Columna 2,Columna 3')) throw new Error('La plantilla CSV no tiene columnas válidas.');
    if (generated.kind === 'html' && !text.includes('<!doctype html>')) throw new Error('La plantilla HTML no tiene un documento válido.');
    if (generated.kind === 'md' && !text.startsWith('# Nuevo documento')) throw new Error('La plantilla Markdown no tiene un título.');
    if (generated.kind === 'py' && !text.includes('def main():')) throw new Error('La plantilla Python no tiene una función principal.');
    if (generated.kind === 'json') JSON.parse(text);
  }

  await page.keyboard.press('F5');
  await page.getByTestId('file-entry').filter({ hasText: 'plantilla-xlsx.xlsx' }).waitFor();

  await page.keyboard.press('Alt+ArrowLeft');
  await page.getByTestId('file-entry').filter({ hasText: 'delta-one.txt' }).waitFor();
  await page.keyboard.press('Alt+ArrowLeft');
  await page.getByTestId('file-entry').filter({ hasText: 'alpha.txt' }).waitFor();

  folderMenu = await openFolderMenu(page, { x: 260, y: 340 });
  await folderMenu.locator('.menu-item').filter({ hasText: 'Ordenar' }).hover();
  const sortSubmenu = page.locator('.context-submenu:visible');
  await sortSubmenu.waitFor({ state: 'visible' });
  if (await sortSubmenu.locator('.menu-item').filter({ hasText: 'Nombre' }).getAttribute('aria-checked') !== 'true') {
    throw new Error('El submenú de ordenación no marca el criterio actual.');
  }
  if (await sortSubmenu.locator('.menu-item').filter({ hasText: 'Ascendente' }).getAttribute('aria-checked') !== 'true') {
    throw new Error('El submenú de ordenación no marca la dirección actual.');
  }
  await sortSubmenu.locator('.menu-item').filter({ hasText: 'Descendente' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="file-entry"]')?.getAttribute('title') === 'typeahead');
  await chooseFolderSort(page, 'Ascendente');
  await page.waitForFunction(() => document.querySelector('[data-testid="file-entry"]')?.getAttribute('title') === 'copies');

  await page.getByRole('button', { name: 'Nueva pestaña', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.browser-tab').length === 2);
  await page.locator('.browser-tab').nth(1).click();
  await page.keyboard.press('Control+l');
  await page.locator('.address-input').fill(sessionPath);
  await page.locator('.address-input').press('Enter');
  await page.getByTestId('file-entry').filter({ hasText: 'session.txt' }).waitFor();
  await page.locator('.search-input').fill('session');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="file-entry"]').length === 1);
  await page.getByRole('button', { name: 'Lista', exact: true }).click();

  await page.getByTestId('workspace-select').selectOption({ label: 'Mi espacio' });
  await waitForActiveWorkspace(page, 'Mi espacio');
  await page.waitForFunction(() => document.querySelectorAll('.browser-tab').length === 1);
  if (await page.locator('.search-input').inputValue()) {
    throw new Error('La búsqueda del primer workspace se mezcló con el segundo.');
  }
  if (!(await page.getByRole('button', { name: 'Detalles', exact: true }).getAttribute('class'))?.includes('active')) {
    throw new Error('La vista del primer workspace no se restauró.');
  }
  if (await page.locator('.workspace-root-row').count() !== 0) {
    throw new Error('No debe mostrarse una fila raíz al cambiar de workspace.');
  }

  await page.getByTestId('workspace-select').selectOption({ label: 'Workspace de prueba' });
  await waitForActiveWorkspace(page, 'Workspace de prueba');
  await page.waitForFunction(() => document.querySelectorAll('.browser-tab').length === 2);
  await page.locator('.browser-tab.active').filter({ hasText: 'session-folder' }).waitFor();
  if (await page.locator('.search-input').inputValue() !== 'session') {
    throw new Error('La búsqueda no se restauró al volver al workspace.');
  }
  if (!(await page.getByRole('button', { name: 'Lista', exact: true }).getAttribute('class'))?.includes('active')) {
    throw new Error('La vista no se restauró al volver al workspace.');
  }
  await page.getByTestId('file-entry').filter({ hasText: 'session.txt' }).waitFor();
  await page.getByRole('button', { name: 'Borrar búsqueda' }).click();
  await page.locator('.browser-tab').nth(1).locator('.tab-close').click();
  await page.waitForFunction(() => document.querySelectorAll('.browser-tab').length === 1);
  await page.getByTestId('file-entry').filter({ hasText: 'beta.txt' }).waitFor();

  await dropShortcut(page, sourcePath, 'Grupo de prueba');
  await dropShortcut(page, betaPath, 'Grupo de prueba');
  await page.getByTitle(sourcePath, { exact: true }).waitFor();
  await page.getByTitle(betaPath, { exact: true }).waitFor();

  await page.evaluate(async ({ source, copies, moved, copiedDestination, movedDestination }) => {
    const copied = await window.electronAPI.paste([source], copies, 'copy');
    if (copied.failed.length) throw new Error(copied.failed[0].message);
    const movedResult = await window.electronAPI.paste([copiedDestination], moved, 'cut');
    if (movedResult.failed.length) throw new Error(movedResult.failed[0].message);
    await window.electronAPI.renamePath(movedDestination, 'renamed.txt');
  }, {
    source: sourcePath,
    copies: copiesPath,
    moved: movedPath,
    copiedDestination: path.join(copiesPath, 'alpha.txt'),
    movedDestination: path.join(movedPath, 'alpha.txt'),
  });
  if (await fs.readFile(path.join(movedPath, 'renamed.txt'), 'utf8') !== 'contenido de prueba') {
    throw new Error('El contenido del archivo cambió durante las operaciones.');
  }

  await page.getByTestId('file-entry').filter({ hasText: 'beta.txt' }).click({ button: 'right' });
  await page.locator('.menu-item').filter({ hasText: 'Renombrar' }).click();
  await page.getByTestId('dialog-input').fill('beta-renamed.txt');
  await page.getByTestId('dialog-confirm').click();
  await page.getByTestId('file-entry').filter({ hasText: 'beta-renamed.txt' }).waitFor();
  await page.waitForTimeout(350);
  let savedWorkspaces = await getSavedWorkspaces(page);
  if (!savedWorkspaces.flatMap((workspace) => collectShortcutPaths(workspace.children)).includes(renamedBetaPath)) {
    throw new Error('El acceso directo no se actualizó después de renombrar el archivo.');
  }

  await page.getByTitle(renamedBetaPath, { exact: true }).click({ button: 'right' });
  await page.locator('.menu-item').filter({ hasText: 'Quitar del workspace' }).click();
  await page.getByRole('button', { name: 'Quitar acceso directo', exact: true }).click();
  await page.getByTitle(renamedBetaPath, { exact: true }).waitFor({ state: 'hidden' });
  await fs.access(renamedBetaPath);

  await page.getByText('Grupo de prueba', { exact: true }).click({ button: 'right' });
  await page.locator('.menu-item').filter({ hasText: 'Renombrar' }).click();
  await page.getByTestId('dialog-input').fill('Grupo renombrado');
  await page.getByTestId('dialog-confirm').click();
  await page.getByText('Grupo renombrado', { exact: true }).waitFor();
  await page.getByText('Grupo renombrado', { exact: true }).click();

  await page.getByTestId('new-group').click();
  await page.getByTestId('dialog-input').fill('Subgrupo');
  await page.getByTestId('dialog-confirm').click();
  await page.getByText('Subgrupo', { exact: true }).waitFor();
  await moveShortcutToGroup(page, sourcePath, 'Subgrupo');

  await page.locator('.search-input').fill('alpha');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="file-entry"]').length === 1);
  await page.locator('.search-input').fill('');
  await page.getByTestId('file-entry').filter({ hasText: 'alpha.txt' }).waitFor();

  await page.getByTestId('file-entry').filter({ hasText: 'alpha.txt' }).click({ button: 'right' });
  await page.locator('.menu-item').filter({ hasText: 'Copiar' }).click();
  await page.getByTestId('file-entry').filter({ hasText: 'paste-target' }).click({ button: 'right' });
  await page.locator('.menu-item').filter({ hasText: 'Pegar' }).click();
  await page.getByText(/1 elemento\(s\) copiado\(s\)/).waitFor();
  if (await fs.readFile(path.join(pasteTargetPath, 'alpha.txt'), 'utf8') !== 'contenido de prueba') {
    throw new Error('El menú contextual no copió el archivo correctamente.');
  }

  await page.getByTestId('file-entry').filter({ hasText: 'native-properties.txt' }).click({ button: 'right' });
  await page.locator('.menu-item').filter({ hasText: 'Propiedades' }).click();
  await openAndCloseNativeProperties('native-properties.txt');
  if (await page.getByRole('dialog').count()) {
    throw new Error('Un archivo individual abrió el diálogo personalizado en vez de Propiedades de Windows.');
  }

  await page.getByTestId('file-entry').filter({ hasText: 'paste-target' }).click({ button: 'right' });
  await page.locator('.menu-item').filter({ hasText: 'Propiedades' }).click();
  await openAndCloseNativeProperties('paste-target');

  const alphaEntry = page.getByTestId('file-entry').filter({ hasText: 'alpha.txt' });
  const nativeEntry = page.getByTestId('file-entry').filter({ hasText: 'native-properties.txt' });
  await alphaEntry.click();
  await nativeEntry.click({ modifiers: ['Control'] });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="file-entry"].selected').length === 2);
  await alphaEntry.click({ button: 'right' });
  await page.locator('.menu-item').filter({ hasText: 'Propiedades' }).click();
  const propertiesDialog = page.getByRole('dialog');
  await propertiesDialog.waitFor();
  if (!(await propertiesDialog.textContent())?.includes('Propiedades (2)')) {
    throw new Error('La selección múltiple no conservó el diálogo personalizado de Propiedades.');
  }
  await propertiesDialog.locator('.modal-footer .primary').click();

  await page.getByRole('button', { name: 'Lista', exact: true }).click();
  await page.getByRole('button', { name: 'Detalles', exact: true }).click();
  const detailsHeader = page.locator('.file-table-header');
  await detailsHeader.click({ button: 'right' });
  const columnMenu = page.locator('.context-menu:visible').last();
  await columnMenu.waitFor();
  for (const label of ['Nombre', 'Fecha de modificación', 'Tipo', 'Tamaño', 'Fecha de creación', 'Dimensiones', 'Duración', 'Ruta de acceso', 'Restablecer columnas', 'Restablecer anchos de columna']) {
    if (!await columnMenu.locator('.menu-item').filter({ hasText: label }).count()) {
      throw new Error(`Falta la columna ${label} en el menú de columnas.`);
    }
  }
  await columnMenu.locator('.menu-item').filter({ hasText: 'Fecha de creación' }).click();
  await detailsHeader.locator('button').filter({ hasText: 'Fecha de creación' }).waitFor();
  await detailsHeader.click({ button: 'right' });
  await page.locator('.context-menu:visible').last().locator('.menu-item').filter({ hasText: 'Dimensiones' }).click();
  await detailsHeader.click({ button: 'right' });
  await page.locator('.context-menu:visible').last().locator('.menu-item').filter({ hasText: 'Duración' }).click();
  await page.getByTestId('file-entry').filter({ hasText: 'preview.png' }).getByText('96 × 64', { exact: true }).waitFor();
  await page.getByTestId('file-entry').filter({ hasText: 'tono.wav' }).getByText('0:01', { exact: true }).waitFor();

  const resizeHandle = detailsHeader.locator('.column-resizer').first();
  const resizeBox = await resizeHandle.boundingBox();
  if (!resizeBox) throw new Error('No se encontró el control para redimensionar columnas.');
  const beforeResize = await detailsHeader.evaluate((element) => element.style.gridTemplateColumns);
  await page.mouse.move(resizeBox.x + 3, resizeBox.y + resizeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(resizeBox.x + 83, resizeBox.y + resizeBox.height / 2, { steps: 5 });
  await page.mouse.up();
  const afterResize = await detailsHeader.evaluate((element) => element.style.gridTemplateColumns);
  if (afterResize === beforeResize || !afterResize.startsWith('380px')) {
    throw new Error(`El ancho de la columna no cambió al arrastrar: ${beforeResize} -> ${afterResize}`);
  }
  await detailsHeader.click({ button: 'right' });
  await page.locator('.context-menu:visible').last().locator('.menu-item').filter({ hasText: 'Restablecer anchos de columna' }).click();
  if (!(await detailsHeader.evaluate((element) => element.style.gridTemplateColumns)).startsWith('300px')) {
    throw new Error('Los anchos de columna no se restablecieron.');
  }
  await detailsHeader.click({ button: 'right' });
  await page.locator('.context-menu:visible').last().locator('.menu-item').filter({ hasText: 'Tipo' }).click();
  if (await detailsHeader.locator('button').filter({ hasText: 'Tipo' }).count()) {
    throw new Error('La columna Tipo no se ocultó desde el menú de columnas.');
  }
  await detailsHeader.click({ button: 'right' });
  await page.locator('.context-menu:visible').last().locator('.menu-item').filter({ hasText: 'Restablecer columnas' }).click();
  await detailsHeader.locator('button').filter({ hasText: 'Tipo' }).waitFor();
  await page.getByTestId('view-grid').click();

  const thumbnailToggle = page.getByTestId('toggle-thumbnails');
  const previewEntry = page.getByTestId('file-entry').filter({ hasText: 'preview.png' });
  const brokenEntry = page.getByTestId('file-entry').filter({ hasText: 'broken.png' });
  if (await thumbnailToggle.isDisabled()) {
    throw new Error('El control de miniaturas debe estar disponible en la vista de cuadrícula.');
  }
  if (await thumbnailToggle.getAttribute('aria-pressed') !== 'true') {
    throw new Error('Las miniaturas deberían estar activadas por defecto en la cuadrícula.');
  }
  const previewThumbnail = previewEntry.getByTestId('entry-thumbnail');
  await previewThumbnail.waitFor();
  const previewSize = await previewThumbnail.evaluate((image) => ({
    width: image.naturalWidth,
    height: image.naturalHeight,
    isPngDataUrl: image.src.startsWith('data:image/png;base64,'),
  }));
  if (!previewSize.isPngDataUrl || previewSize.width !== 96 || previewSize.height !== 64) {
    throw new Error('La miniatura no se generó correctamente a partir de la imagen real.');
  }
  await brokenEntry.locator('.entry-icon').waitFor();
  if (await brokenEntry.getByTestId('entry-thumbnail').count()) {
    throw new Error('Una imagen inválida no debería mostrar una miniatura.');
  }

  await thumbnailToggle.click();
  if (await thumbnailToggle.getAttribute('aria-pressed') !== 'false') {
    throw new Error('El botón no desactivó las miniaturas.');
  }
  if (await page.getByTestId('entry-thumbnail').count()) {
    throw new Error('Las miniaturas siguen visibles después de desactivarlas.');
  }
  if (!await previewEntry.locator('.file-tile-icon .entry-icon').count()) {
    throw new Error('La vista sin miniaturas no restauró el icono genérico.');
  }

  await page.getByRole('button', { name: 'Lista', exact: true }).click();
  if (!await thumbnailToggle.isDisabled()) {
    throw new Error('El control de miniaturas debe estar deshabilitado en la vista de lista.');
  }
  await page.getByRole('button', { name: 'Detalles', exact: true }).click();
  if (!await thumbnailToggle.isDisabled()) {
    throw new Error('El control de miniaturas debe estar deshabilitado en la vista de detalles.');
  }
  await page.getByTestId('view-grid').click();
  if (await thumbnailToggle.getAttribute('aria-pressed') !== 'false') {
    throw new Error('La preferencia de miniaturas no se conservó al cambiar de vista.');
  }
  await thumbnailToggle.click();
  await previewEntry.getByTestId('entry-thumbnail').waitFor();

  await page.getByTestId('open-global-search').click();
  await page.getByTestId('global-search-input').fill('alpha');
  await page.getByLabel('Ámbito de búsqueda').selectOption('workspace');
  await page.getByLabel('Tipo de resultado').selectOption('files');
  await page.getByLabel('Filtrar por extensión').fill('txt');
  const globalResult = page.getByTestId('global-search-result').filter({ hasText: 'alpha.txt' });
  await globalResult.waitFor();
  if (await globalResult.getAttribute('data-path') !== sourcePath) {
    throw new Error('La búsqueda global no encontró el acceso directo esperado.');
  }
  await page.screenshot({ path: path.join(artifactsPath, 'global-search.png') });
  await page.getByLabel('Tipo de resultado').selectOption('images');
  await page.getByText('No se encontraron resultados con estos filtros.', { exact: true }).waitFor();
  await page.getByLabel('Tipo de resultado').selectOption('files');
  await globalResult.waitFor();

  await page.getByTestId('save-search').click();
  await page.getByTestId('saved-search-name').fill('Búsqueda alpha');
  await page.locator('.saved-search-form .button.primary').click();
  await page.getByTestId('saved-search').filter({ hasText: 'Búsqueda alpha' }).waitFor();

  await page.getByTestId('global-search-input').fill('beta');
  await page.getByTestId('saved-search').filter({ hasText: 'Búsqueda alpha' }).locator('button').first().click();
  if (await page.getByTestId('global-search-input').inputValue() !== 'alpha') {
    throw new Error('La búsqueda guardada no restauró su consulta.');
  }
  await globalResult.waitFor();
  await page.locator('.global-search-modal .modal-footer .button').click();

  const sourceShortcut = page.locator('.workspace-row-name').filter({ hasText: /^alpha\.txt$/ }).locator('..');
  await sourceShortcut.click({ button: 'right' });
  await page.locator('.menu-item').filter({ hasText: 'Etiquetas y notas…' }).click();
  await page.getByTestId('metadata-tags').fill('Cliente, Urgente');
  await page.getByTestId('metadata-note').fill('Revisar contrato');
  await page.getByTestId('metadata-save').click();
  await page.getByText('cliente +1', { exact: true }).waitFor();
  if (!(await sourceShortcut.getAttribute('title'))?.includes('Revisar contrato')) {
    throw new Error('La nota no se muestra en el acceso directo del workspace.');
  }

  await page.locator('.navigation-recent').filter({ hasText: 'session-folder' }).click();
  await page.getByTestId('file-entry').filter({ hasText: 'session.txt' }).waitFor();

  await page.keyboard.press('Control+p');
  await page.getByTestId('command-palette-input').fill('vista previa');
  await page.getByTestId('command-palette-input').press('Enter');
  await page.getByTestId('preview-pane').waitFor();
  await page.getByRole('button', { name: 'Cerrar vista previa' }).click();
  await page.getByTestId('preview-pane').waitFor({ state: 'hidden' });

  await page.keyboard.press('Control+l');
  await page.locator('.address-input').fill(fixturePath);
  await page.locator('.address-input').press('Enter');
  await page.getByTestId('file-entry').filter({ hasText: 'alpha.txt' }).waitFor();

  await page.waitForTimeout(350);
  savedWorkspaces = await getSavedWorkspaces(page);
  const shortcutPaths = savedWorkspaces.flatMap((workspace) => collectShortcutPaths(workspace.children));
  if (!shortcutPaths.includes(sourcePath)) throw new Error('El acceso directo no se persistió.');
  if (shortcutPaths.includes(betaPath) || shortcutPaths.includes(renamedBetaPath)) {
    throw new Error('El acceso directo eliminado sigue persistido.');
  }

  await page.screenshot({ path: path.join(artifactsPath, 'smoke.png') });

  await page.getByRole('button', { name: 'Nueva pestaña', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.browser-tab').length === 2);
  await page.locator('.browser-tab').nth(1).click();
  await page.keyboard.press('Control+l');
  await page.locator('.address-input').fill(sessionPath);
  await page.locator('.address-input').press('Enter');
  await page.getByTestId('file-entry').filter({ hasText: 'session.txt' }).waitFor();
  await page.getByRole('button', { name: 'Lista', exact: true }).click();
  await page.locator('.search-input').fill('session');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="file-entry"]').length === 1);
  await page.waitForTimeout(350);

  const stateBeforeClose = await page.evaluate(() => window.electronAPI.getWorkspaceState());
  const persistedWorkspace = stateBeforeClose.workspaces.find((workspace) => workspace.name === 'Workspace de prueba');
  const persistedSession = persistedWorkspace && stateBeforeClose.sessions[persistedWorkspace.id];
  if (stateBeforeClose.activeWorkspaceId !== persistedWorkspace?.id) {
    throw new Error('El workspace activo no se guardó en la memoria persistente.');
  }
  if (persistedSession?.tabs.length !== 2 || persistedSession.activeTabId !== persistedSession.tabs[1]?.id) {
    throw new Error('Las pestañas del workspace no se guardaron correctamente.');
  }
  const activePersistedTab = persistedSession.tabs[1];
  if (activePersistedTab.path !== sessionPath || activePersistedTab.search !== 'session' || activePersistedTab.view !== 'list') {
    throw new Error('La ubicación, búsqueda o vista de la pestaña activa no se guardaron.');
  }
  if (!collectShortcutPaths(persistedWorkspace.children).includes(sourcePath)) {
    throw new Error('El acceso directo no se guardó dentro del workspace.');
  }
  if (!JSON.stringify(persistedWorkspace.children).includes('Grupo renombrado') || !JSON.stringify(persistedWorkspace.children).includes('Subgrupo')) {
    throw new Error('Los grupos y subgrupos no se guardaron dentro del workspace.');
  }
  if (!persistedWorkspace.savedSearches.some((search) => search.name === 'Búsqueda alpha' && search.query === 'alpha')) {
    throw new Error('La búsqueda guardada no se persistió.');
  }
  const persistedMetadata = Object.entries(persistedWorkspace.pathMetadata)
    .find(([itemPath]) => itemPath.toLowerCase() === sourcePath.toLowerCase())?.[1];
  if (!persistedMetadata || persistedMetadata.tags.join(',') !== 'cliente,urgente' || persistedMetadata.note !== 'Revisar contrato') {
    throw new Error('Las etiquetas y notas no se persistieron.');
  }
  if (!persistedWorkspace.recents.some((recent) => recent.path === sessionPath)) {
    throw new Error('Los archivos y carpetas recientes no se persistieron.');
  }
  const diskState = JSON.parse(await fs.readFile(path.join(profilePath, 'workspaces.json'), 'utf8'));
  if (diskState.version !== 2 || diskState.sessions[persistedWorkspace.id]?.tabs.length !== 2) {
    throw new Error('El archivo de memoria no contiene el estado completo por workspace.');
  }

  await app.close();
  app = null;
  app = await electron.launch({
    executablePath: require('electron'),
    args: ['.', `--user-data-dir=${profilePath}`],
    cwd: root,
    env: { ...process.env, NODE_ENV: 'production' },
  });
  page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.waitForSelector('[data-testid="app-root"]');
  await waitForActiveWorkspace(page, 'Workspace de prueba');
  await page.waitForFunction(() => document.querySelectorAll('.browser-tab').length === 2);
  await page.locator('.browser-tab.active').filter({ hasText: 'session-folder' }).waitFor();
  if (await page.locator('.search-input').inputValue() !== 'session') {
    throw new Error('La búsqueda no se restauró después de cerrar la aplicación.');
  }
  if (!(await page.getByRole('button', { name: 'Lista', exact: true }).getAttribute('class'))?.includes('active')) {
    throw new Error('La vista no se restauró después de cerrar la aplicación.');
  }
  await page.getByTestId('file-entry').filter({ hasText: 'session.txt' }).waitFor();

  await page.locator('.browser-tab').nth(0).click();
  await page.getByTestId('file-entry').filter({ hasText: 'alpha.txt' }).waitFor();
  if (!(await page.getByTestId('view-grid').getAttribute('class'))?.includes('active')) {
    throw new Error('La vista de la primera pestaña no se restauró.');
  }
  if (await page.getByTestId('toggle-thumbnails').getAttribute('aria-pressed') !== 'true') {
    throw new Error('La preferencia de miniaturas no se restauró.');
  }
  await page.getByText('Grupo renombrado', { exact: true }).waitFor();
  await page.getByText('Subgrupo', { exact: true }).waitFor();
  await page.getByText('cliente +1', { exact: true }).waitFor();
  await page.locator('.navigation-recent').filter({ hasText: 'session-folder' }).waitFor();
  const restoredShortcut = page.locator('.workspace-row-name').filter({ hasText: /^alpha\.txt$/ }).locator('..');
  if (!(await restoredShortcut.getAttribute('title'))?.includes('Revisar contrato')) {
    throw new Error('Los metadatos del acceso directo no se restauraron después de reiniciar.');
  }
  await page.keyboard.press('Control+p');
  await page.getByTestId('command-palette-input').fill('búsqueda alpha');
  await page.getByTestId('command-palette-item').filter({ hasText: 'Búsqueda alpha' }).waitFor();
  await page.keyboard.press('Escape');

  await page.getByTestId('new-workspace').click();
  await page.getByTestId('dialog-input').fill('Workspace temporal');
  await page.getByTestId('dialog-confirm').click();
  await waitForActiveWorkspace(page, 'Workspace temporal');
  await page.getByRole('button', { name: 'Nueva pestaña', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.browser-tab').length === 2);
  await page.getByTestId('workspace-options').click();
  await page.locator('.menu-item').filter({ hasText: 'Eliminar workspace' }).click();
  await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  await waitForActiveWorkspace(page, 'Mi espacio');
  await page.waitForFunction(() => document.querySelectorAll('.browser-tab').length === 1);
  const deletedWorkspaceStillListed = await page.getByTestId('workspace-select').evaluate((select) =>
    [...select.options].some((option) => option.textContent === 'Workspace temporal'));
  if (deletedWorkspaceStillListed) {
    throw new Error('El workspace eliminado sigue en el selector.');
  }

  await page.keyboard.press('Control+l');
  await page.locator('.address-input').fill(fixturePath);
  await page.locator('.address-input').press('Enter');
  await page.getByTestId('file-entry').filter({ hasText: 'alpha.txt' }).waitFor();
  folderMenu = await openFolderMenu(page, { x: 260, y: 340 });
  await folderMenu.locator('.menu-item').filter({ hasText: 'Nuevo' }).hover();
  await page.locator('.context-submenu:visible .menu-item').filter({ hasText: 'Carpeta' }).click();
  await page.getByTestId('dialog-input').fill('undo-ui-folder');
  await page.getByTestId('dialog-confirm').click();
  const undoFolderEntry = page.getByTestId('file-entry').filter({ hasText: 'undo-ui-folder' });
  await undoFolderEntry.waitFor();
  if (await page.getByTestId('undo-operation').isDisabled()) {
    throw new Error('El botón Deshacer no se habilitó después de crear una carpeta.');
  }
  await page.keyboard.press('Control+z');
  await undoFolderEntry.waitFor({ state: 'hidden' });
  if (await fs.access(path.join(fixturePath, 'undo-ui-folder')).then(() => true, () => false)) {
    throw new Error('Deshacer no eliminó la carpeta recién creada.');
  }
  await page.waitForFunction(() => document.querySelector('[data-testid="undo-operation"]')?.disabled);

  const undoFixturePath = path.join(fixturePath, 'undo-operations');
  const undoCopyPath = path.join(undoFixturePath, 'copies');
  const undoMovePath = path.join(undoFixturePath, 'moved');
  const undoOriginalPath = path.join(undoFixturePath, 'original.txt');
  const undoDeletePath = path.join(undoFixturePath, 'delete-me.txt');
  await fs.mkdir(undoCopyPath, { recursive: true });
  await fs.mkdir(undoMovePath, { recursive: true });
  await fs.writeFile(undoOriginalPath, 'contenido original', 'utf8');
  await fs.writeFile(undoDeletePath, 'contenido eliminado', 'utf8');

  const undoChecks = await page.evaluate(async ({ fixturePath, copyPath, movePath, originalPath, deletePath }) => {
    const api = window.electronAPI;
    const checkUndo = async (label) => {
      const result = await api.undoLastOperation();
      if (result.failed.length) throw new Error(`${label}: ${result.failed[0].message}`);
      return result;
    };
    await api.createFile(fixturePath, 'created-by-undo', 'txt');
    await checkUndo('crear archivo');
    await api.renamePath(originalPath, 'renamed-by-undo.txt');
    await checkUndo('renombrar');
    const copied = await api.paste([originalPath], copyPath, 'copy');
    if (copied.failed.length) throw new Error(copied.failed[0].message);
    await checkUndo('copiar');
    const moved = await api.paste([originalPath], movePath, 'cut');
    if (moved.failed.length) throw new Error(moved.failed[0].message);
    await checkUndo('mover');
    const deleted = await api.deletePaths([deletePath]);
    if (deleted.failed.length) throw new Error(deleted.failed[0].message);
    await checkUndo('restaurar');
    return api.getUndoState();
  }, {
    fixturePath: undoFixturePath,
    copyPath: undoCopyPath,
    movePath: undoMovePath,
    originalPath: undoOriginalPath,
    deletePath: undoDeletePath,
  });
  if (undoChecks.available) throw new Error('El historial de deshacer no quedó vacío tras completar las operaciones.');
  if (await fs.access(path.join(undoFixturePath, 'created-by-undo.txt')).then(() => true, () => false)) {
    throw new Error('Deshacer no eliminó el archivo recién creado.');
  }
  if (await fs.access(path.join(undoFixturePath, 'renamed-by-undo.txt')).then(() => true, () => false)) {
    throw new Error('Deshacer no recuperó el nombre original del archivo.');
  }
  if (await fs.readFile(undoOriginalPath, 'utf8') !== 'contenido original') {
    throw new Error('Deshacer no restauró el archivo movido.');
  }
  if (await fs.access(path.join(undoCopyPath, 'original.txt')).then(() => true, () => false)) {
    throw new Error('Deshacer no eliminó la copia.');
  }
  if (await fs.access(path.join(undoMovePath, 'original.txt')).then(() => true, () => false)) {
    throw new Error('Deshacer no revirtió el movimiento.');
  }
  if (await fs.readFile(undoDeletePath, 'utf8') !== 'contenido eliminado') {
    throw new Error('Deshacer no restauró el archivo desde la Papelera.');
  }

  const guardedDelete = await page.evaluate(async (rootPath) => {
    const result = await window.electronAPI.deletePaths([rootPath]);
    return { succeeded: result.succeeded.length, failures: result.failed.map((failure) => failure.message) };
  }, 'Z:\\');
  if (guardedDelete.succeeded !== 0 || !guardedDelete.failures.some((message) => message.includes('unidad completa'))) {
    throw new Error(`La app no bloqueó la eliminación de una unidad completa: ${JSON.stringify(guardedDelete)}`);
  }

  await fs.writeFile(documentPath, createDocxFixture('Informe de prueba de File Workspace'));
  await fs.writeFile(pdfPath, createPdfFixture('PDF de prueba de File Workspace'));
  await page.keyboard.press('F5');
  await page.getByTestId('file-entry').filter({ hasText: 'alpha.txt' }).waitFor();
  await page.getByTestId('toggle-preview').click();
  await page.getByTestId('preview-pane').waitFor();
  await page.getByTestId('file-entry').filter({ hasText: 'alpha.txt' }).click();
  await page.getByTestId('preview-text').waitFor();
  if (!(await page.getByTestId('preview-text').textContent())?.includes('contenido de prueba')) {
    throw new Error('El panel de vista previa no mostró el contenido de texto.');
  }
  await page.getByTestId('file-entry').filter({ hasText: 'preview.png' }).click();
  await page.getByTestId('preview-image').waitFor();
  const previewImageSize = await page.getByTestId('preview-image').evaluate((image) => ({
    width: image.naturalWidth,
    height: image.naturalHeight,
    isPngDataUrl: image.src.startsWith('data:image/png;base64,'),
  }));
  if (!previewImageSize.isPngDataUrl || previewImageSize.width !== 96 || previewImageSize.height !== 64) {
    throw new Error('El panel de vista previa no mostró la imagen real.');
  }
  await page.screenshot({ path: path.join(artifactsPath, 'preview-pane.png') });

  await page.getByTestId('file-entry').filter({ hasText: 'informe.docx' }).click();
  await page.getByTestId('preview-text').waitFor();
  if (!(await page.getByTestId('preview-text').textContent())?.includes('Informe de prueba de File Workspace')) {
    throw new Error('La vista previa no extrajo el texto del documento DOCX.');
  }

  await page.getByTestId('file-entry').filter({ hasText: 'informe.pdf' }).click();
  await page.getByTestId('preview-text').waitFor();
  if (!(await page.getByTestId('preview-text').textContent())?.includes('PDF de prueba de File Workspace')) {
    throw new Error('La vista previa no extrajo el texto del documento PDF.');
  }

  const contentSearch = await page.evaluate(async ({ textPath, docPath, pdfPath, currentPath }) => {
    const shortcuts = [textPath, docPath, pdfPath].map((targetPath, index) => ({
      id: `fixture-shortcut-${index}`,
      type: 'shortcut',
      name: 'fixture',
      targetPath,
      targetKind: 'file',
      addedAt: new Date().toISOString(),
    }));
    const filters = { scope: 'workspace', kind: 'all', extensions: '', modified: 'any', content: true };
    const withContent = await window.electronAPI.searchGlobal('prueba', filters, shortcuts, currentPath);
    const withoutContent = await window.electronAPI.searchGlobal(
      'prueba',
      { ...filters, content: false },
      shortcuts,
      currentPath,
    );
    return {
      withContent: withContent.entries.map((entry) => ({
        path: entry.path,
        matchedInContent: entry.matchedInContent === true,
      })),
      withoutContentCount: withoutContent.entries.length,
    };
  }, { textPath: sourcePath, docPath: documentPath, pdfPath, currentPath: fixturePath });
  if (!contentSearch.withContent.some((entry) => entry.path === sourcePath && entry.matchedInContent)) {
    throw new Error('La búsqueda por contenido no encontró el texto dentro de alpha.txt.');
  }
  if (!contentSearch.withContent.some((entry) => entry.path === documentPath && entry.matchedInContent)) {
    throw new Error('La búsqueda por contenido no encontró el texto dentro del DOCX.');
  }
  if (!contentSearch.withContent.some((entry) => entry.path === pdfPath && entry.matchedInContent)) {
    throw new Error('La búsqueda por contenido no encontró el texto dentro del PDF.');
  }
  if (contentSearch.withoutContentCount !== 0) {
    throw new Error('La búsqueda por nombre no debe devolver coincidencias solo de contenido.');
  }

  await page.getByRole('button', { name: 'Cerrar vista previa' }).click();
  await page.getByTestId('preview-pane').waitFor({ state: 'hidden' });

  const computerSearch = await page.evaluate(async ({ expectedPath, currentPath }) => {
    const result = await window.electronAPI.searchGlobal(
      'preview.png',
      { scope: 'computer', kind: 'images', extensions: 'png', modified: 'any' },
      [],
      currentPath,
    );
    return {
      found: result.entries.some((entry) => entry.path === expectedPath),
      entries: result.entries.slice(0, 5).map((entry) => entry.path),
      scanned: result.scanned,
      truncated: result.truncated,
      errors: result.errors,
      cancelled: result.cancelled,
    };
  }, { expectedPath: thumbnailPath, currentPath: fixturePath });
  if (!computerSearch.found) {
    throw new Error(`La búsqueda global no encontró un archivo fuera del workspace: ${JSON.stringify(computerSearch)}`);
  }

  await page.getByTestId('workspace-select').selectOption({ label: 'Workspace de prueba' });
  await page.getByTestId('open-global-search').click();
  await page.getByTestId('global-search-input').fill('alpha');
  await page.getByLabel('Ámbito de búsqueda').selectOption('workspace');
  await page.getByLabel('Tipo de resultado').selectOption('files');
  await page.getByLabel('Filtrar por extensión').fill('txt');
  const restoredGlobalResult = page.getByTestId('global-search-result').filter({ hasText: 'alpha.txt' });
  await restoredGlobalResult.waitFor();
  if (await restoredGlobalResult.getAttribute('data-path') !== sourcePath) {
    throw new Error('La búsqueda global no funcionó después de reiniciar la aplicación.');
  }
  await page.getByTestId('content-search-toggle').check();
  await page.getByTestId('global-search-input').fill('contenido de prueba');
  const contentUiResult = page.getByTestId('global-search-result').filter({ hasText: 'alpha.txt' });
  await contentUiResult.waitFor();
  if (!await contentUiResult.locator('.content-match-badge').count()) {
    throw new Error('La interfaz no indicó que el resultado provino del contenido del archivo.');
  }
  await page.locator('.global-search-modal .modal-footer .button').click();

  await page.waitForTimeout(350);
  const persistenceCheck = await page.evaluate(async () => {
    const api = window.electronAPI;
    const state = await api.getWorkspaceState();
    const workspace = state.workspaces[0];
    const filters = { scope: 'computer', kind: 'all', extensions: '', modified: 'any' };

    await api.saveWorkspaceState({
      ...state,
      version: 2,
      workspaces: [{
        ...workspace,
        savedSearches: [],
        smartCollections: [{
          id: 'legacy-collection',
          name: 'Colección heredada',
          query: 'heredada',
          filters,
          createdAt: new Date().toISOString(),
        }],
        recents: [],
        pathMetadata: {},
      }],
    });
    const migratedState = await api.getWorkspaceState();

    const searches = Array.from({ length: 55 }, (_, index) => ({
      id: `search-${index}`,
      name: `Búsqueda ${index}`,
      query: 'consulta',
      filters,
      createdAt: new Date().toISOString(),
    }));
    const recents = Array.from({ length: 35 }, (_, index) => ({
      path: `C:\\recent-${index}.txt`,
      name: `recent-${index}.txt`,
      kind: 'file',
      extension: 'txt',
      openedAt: new Date().toISOString(),
    }));
    const pathMetadata = Object.fromEntries(Array.from({ length: 505 }, (_, index) => [
      `c:\\metadata-${index}.txt`,
      {
        tags: Array.from({ length: 15 }, (_, tagIndex) => `etiqueta-${tagIndex}`),
        note: 'n'.repeat(2100),
        updatedAt: new Date().toISOString(),
      },
    ]));
    await api.saveWorkspaceState({
      ...state,
      version: 2,
      workspaces: [{ ...workspace, savedSearches: searches, recents, pathMetadata }],
    });
    return { migratedState, limitedState: await api.getWorkspaceState() };
  });
  const migratedWorkspace = persistenceCheck.migratedState.workspaces[0];
  if (!migratedWorkspace?.savedSearches.some((search) => search.name === 'Colección heredada') ||
      'smartCollections' in (migratedWorkspace ?? {})) {
    throw new Error('Las colecciones antiguas no se migraron a búsquedas guardadas.');
  }
  const limitedWorkspace = persistenceCheck.limitedState.workspaces[0];
  if (limitedWorkspace.savedSearches.length !== 50) {
    throw new Error('No se aplicó el límite de búsquedas guardadas.');
  }
  if (limitedWorkspace.recents.length !== 30 || Object.keys(limitedWorkspace.pathMetadata).length !== 500) {
    throw new Error('No se aplicaron los límites de recientes y metadatos.');
  }
  const limitedMetadata = Object.values(limitedWorkspace.pathMetadata)[0];
  if (limitedMetadata.tags.length !== 12 || limitedMetadata.note.length !== 2000) {
    throw new Error('No se aplicaron los límites de etiquetas y notas.');
  }

  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Smoke test passed: native Windows properties for files and folders, custom multi-selection properties, keyboard type-ahead selection and folder opening, folder background context menu plus file and folder context menus with Nuevo and Abrir terminal, common file types including valid DOCX, XLSX, PPTX and PDF templates, non-overwriting file creation, multi-level undo for create, rename, copy, move and Recycle Bin restore, side preview pane for text, images and extracted DOCX/PDF text, global workspace search with type and extension filters plus content search inside text files and DOCX/PDF documents, saved searches, legacy collection migration, path tags and notes, recent items, Ctrl+P command palette, custom detail columns, single-click folder shortcuts with tab creation and reuse, persistence limits, sorting, single-workspace selector, independent workspace tabs and view state, workspace creation/deletion, navigation, views, image thumbnails with toggle and fallback, search, context menus, nested groups, shortcut drag-and-drop, copy, move, rename, shortcut reference updates, and full per-workspace persistence across application restarts.');
} finally {
  if (app) await app.close();
  await fs.rm(profilePath, { recursive: true, force: true }).catch(() => undefined);
  await fs.rm(fixturePath, { recursive: true, force: true }).catch(() => undefined);
}
