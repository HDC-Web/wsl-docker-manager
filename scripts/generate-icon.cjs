// 生成应用/托盘图标（ICO + PNG），不依赖第三方图像库。
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

const SIZE = 256
const OUT_DIR = path.join(__dirname, '..', 'resources')

function crc32(buffer) {
  let table = crc32.table
  if (!table) {
    table = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c
    }
    crc32.table = table
  }
  let crc = -1
  for (const byte of buffer) crc = (crc >>> 8) ^ table[(crc ^ byte) & 0xff]
  return (crc ^ -1) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeBuffer = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0)
  return Buffer.concat([length, typeBuffer, data, crc])
}

function buildPng() {
  const stride = SIZE * 4 + 1
  const raw = Buffer.alloc(stride * SIZE)
  const inBox = (x, y, bx, by, bw, bh) => x >= bx && x < bx + bw && y >= by && y < by + bh

  for (let y = 0; y < SIZE; y++) {
    const rowStart = y * stride
    raw[rowStart] = 0 // filter: none
    for (let x = 0; x < SIZE; x++) {
      const idx = rowStart + 1 + x * 4
      const dx = x - 128
      const dy = y - 128
      const inside = dx * dx + dy * dy <= 116 * 116
      let r = 0, g = 0, b = 0, a = 0
      if (inside) {
        // Docker 蓝底
        r = 36; g = 150; b = 237; a = 255
        // 白色集装箱：上层 3 个、下层 2 个，象征容器管理
        const white =
          inBox(x, y, 62, 88, 42, 36) ||
          inBox(x, y, 108, 88, 42, 36) ||
          inBox(x, y, 154, 88, 40, 36) ||
          inBox(x, y, 85, 132, 42, 36) ||
          inBox(x, y, 131, 132, 42, 36)
        if (white) { r = 255; g = 255; b = 255 }
        // 底部白色波浪（鲸鱼/WSL 意象）
        if (y > 180 && y < 196) {
          const wave = 182 + Math.round(5 * Math.sin((x - 48) / 14))
          if (y >= wave && y < wave + 6) { r = 255; g = 255; b = 255 }
        }
      }
      raw[idx] = r; raw[idx + 1] = g; raw[idx + 2] = b; raw[idx + 3] = a
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(SIZE, 0)
  ihdr.writeUInt32BE(SIZE, 4)
  ihdr[8] = 8  // bit depth
  ihdr[9] = 6  // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function buildIco(png) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(1, 4)

  const entry = Buffer.alloc(16)
  entry[0] = 0   // 256 宽（0 表示 256）
  entry[1] = 0   // 256 高
  entry[2] = 0   // 调色板颜色数
  entry[3] = 0
  entry.writeUInt16LE(1, 4)   // planes
  entry.writeUInt16LE(32, 6)  // bit depth
  entry.writeUInt32LE(png.length, 8)
  entry.writeUInt32LE(22, 12)

  return Buffer.concat([header, entry, png])
}

fs.mkdirSync(OUT_DIR, { recursive: true })
const png = buildPng()
fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), png)
fs.writeFileSync(path.join(OUT_DIR, 'tray.ico'), buildIco(png))
console.log('generated', path.join(OUT_DIR, 'icon.png'), path.join(OUT_DIR, 'tray.ico'))
