/**
 * Minimal, strictly synchronous, zero-dependency RFC 1951 DEFLATE + Gzip/Zlib inflater
 * with hard zip-bomb limits for browser execution inside Input Kit's synchronous pipeline.
 */

const MAX_COMPRESSED_BYTES = 8192;
const MAX_OUTPUT_BYTES = 16384;
const MAX_RATIO = 20;

const LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LEN_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

interface HuffTable {
  counts: Int32Array;
  symbols: Int32Array;
  maxBits: number;
}

function buildHuff(lengths: Uint8Array, count: number): HuffTable | null {
  const counts = new Int32Array(16);
  let maxBits = 0;
  for (let i = 0; i < count; i++) {
    const l = lengths[i]!;
    if (l > 15) return null;
    if (l > 0) {
      counts[l]!++;
      if (l > maxBits) maxBits = l;
    }
  }
  if (maxBits === 0) return { counts, symbols: new Int32Array(0), maxBits: 0 };
  const offsets = new Int32Array(16);
  let sum = 0;
  for (let b = 1; b <= 15; b++) {
    offsets[b] = sum;
    sum += counts[b]!;
  }
  const symbols = new Int32Array(sum);
  for (let i = 0; i < count; i++) {
    const l = lengths[i]!;
    if (l > 0) symbols[offsets[l]!++] = i;
  }
  return { counts, symbols, maxBits };
}

const FIXED_LIT_LENGTHS = new Uint8Array(288);
for (let i = 0; i <= 143; i++) FIXED_LIT_LENGTHS[i] = 8;
for (let i = 144; i <= 255; i++) FIXED_LIT_LENGTHS[i] = 9;
for (let i = 256; i <= 279; i++) FIXED_LIT_LENGTHS[i] = 7;
for (let i = 280; i <= 287; i++) FIXED_LIT_LENGTHS[i] = 8;
const FIXED_DIST_LENGTHS = new Uint8Array(32).fill(5);
const FIXED_LIT_TABLE = buildHuff(FIXED_LIT_LENGTHS, 288)!;
const FIXED_DIST_TABLE = buildHuff(FIXED_DIST_LENGTHS, 32)!;

function inflateRaw(data: Uint8Array, start: number, end: number, maxOut: number): Uint8Array | null {
  let bytePos = start;
  let bitBuf = 0;
  let bitCnt = 0;

  const needBits = (n: number): boolean => {
    while (bitCnt < n) {
      if (bytePos >= end) return false;
      bitBuf |= data[bytePos++]! << bitCnt;
      bitCnt += 8;
    }
    return true;
  };
  const readBits = (n: number): number => {
    if (n === 0) return 0;
    if (!needBits(n)) return -1;
    const val = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCnt -= n;
    return val;
  };
  const decodeSym = (t: HuffTable): number => {
    let code = 0;
    let first = 0;
    let idx = 0;
    for (let len = 1; len <= t.maxBits; len++) {
      const bit = readBits(1);
      if (bit < 0) return -1;
      code |= bit;
      const count = t.counts[len]!;
      if (code - count < first) return t.symbols[idx + (code - first)]!;
      idx += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    return -1;
  };

  const out = new Uint8Array(maxOut);
  let outPos = 0;

  while (true) {
    const bfinal = readBits(1);
    const btype = readBits(2);
    if (bfinal < 0 || btype < 0 || btype === 3) return null;

    if (btype === 0) {
      // Stored uncompressed block
      bitBuf = 0;
      bitCnt = 0;
      if (bytePos + 4 > end) return null;
      const len = data[bytePos]! | (data[bytePos + 1]! << 8);
      const nlen = data[bytePos + 2]! | (data[bytePos + 3]! << 8);
      bytePos += 4;
      if ((len ^ 0xffff) !== nlen) return null;
      if (bytePos + len > end || outPos + len > maxOut) return null;
      out.set(data.subarray(bytePos, bytePos + len), outPos);
      bytePos += len;
      outPos += len;
    } else {
      let litTable: HuffTable | null = FIXED_LIT_TABLE;
      let distTable: HuffTable | null = FIXED_DIST_TABLE;

      if (btype === 2) {
        const hlit = readBits(5) + 257;
        const hdist = readBits(5) + 1;
        const hclen = readBits(4) + 4;
        if (hlit < 257 || hdist < 1 || hclen < 4 || hlit > 286 || hdist > 30) return null;
        const clLens = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) {
          const v = readBits(3);
          if (v < 0) return null;
          clLens[CL_ORDER[i]!] = v;
        }
        const clTable = buildHuff(clLens, 19);
        if (!clTable) return null;

        const total = hlit + hdist;
        const lens = new Uint8Array(total);
        let idx = 0;
        while (idx < total) {
          const sym = decodeSym(clTable);
          if (sym < 0) return null;
          if (sym < 16) {
            lens[idx++] = sym;
          } else {
            let rep = 0;
            let fill = 0;
            if (sym === 16) {
              if (idx === 0) return null;
              const extra = readBits(2);
              if (extra < 0) return null;
              rep = 3 + extra;
              fill = lens[idx - 1]!;
            } else if (sym === 17) {
              const extra = readBits(3);
              if (extra < 0) return null;
              rep = 3 + extra;
            } else {
              const extra = readBits(7);
              if (extra < 0) return null;
              rep = 11 + extra;
            }
            if (idx + rep > total) return null;
            for (let r = 0; r < rep; r++) lens[idx++] = fill;
          }
        }
        litTable = buildHuff(lens.subarray(0, hlit), hlit);
        distTable = buildHuff(lens.subarray(hlit), hdist);
        if (!litTable || !distTable) return null;
      }

      while (true) {
        const sym = decodeSym(litTable);
        if (sym < 0) return null;
        if (sym < 256) {
          if (outPos >= maxOut) return null;
          out[outPos++] = sym;
        } else if (sym === 256) {
          break;
        } else {
          const lIdx = sym - 257;
          if (lIdx >= LEN_BASE.length) return null;
          const extraLen = readBits(LEN_EXTRA[lIdx]!);
          if (extraLen < 0) return null;
          const matchLen = LEN_BASE[lIdx]! + extraLen;

          const dSym = decodeSym(distTable);
          if (dSym < 0 || dSym >= DIST_BASE.length) return null;
          const extraDist = readBits(DIST_EXTRA[dSym]!);
          if (extraDist < 0) return null;
          const dist = DIST_BASE[dSym]! + extraDist;
          if (dist > outPos || outPos + matchLen > maxOut) return null;

          for (let k = 0; k < matchLen; k++) {
            out[outPos] = out[outPos - dist]!;
            outPos++;
          }
        }
      }
    }

    if (bfinal === 1) break;
  }

  return out.subarray(0, outPos);
}

/**
 * Synchronously inflates a gzip (`H4sI...`) or zlib (`eJz...`/`eJw...`) Base64 payload to UTF-8 text.
 * Returns null on invalid stream, non-UTF-8 binary data, or zip-bomb limit violation.
 */
export function inflateBase64Bytes(bytes: Uint8Array): string | null {
  if (bytes.length < 10 || bytes.length > MAX_COMPRESSED_BYTES) return null;
  const maxOut = Math.min(MAX_OUTPUT_BYTES, bytes.length * MAX_RATIO);

  let rawStart = -1;
  let rawEnd = bytes.length;

  // Gzip header: 1f 8b 08
  if (bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08) {
    const flg = bytes[3]!;
    let pos = 10;
    if (flg & 0x04) {
      if (pos + 2 > bytes.length) return null;
      const xlen = bytes[pos]! | (bytes[pos + 1]! << 8);
      pos += 2 + xlen;
    }
    if (flg & 0x08) {
      while (pos < bytes.length && bytes[pos] !== 0) pos++;
      pos++;
    }
    if (flg & 0x10) {
      while (pos < bytes.length && bytes[pos] !== 0) pos++;
      pos++;
    }
    if (flg & 0x02) pos += 2;
    if (pos >= bytes.length - 8) return null;
    rawStart = pos;
    rawEnd = bytes.length - 8;
  } else if (bytes[0] === 0x78 && (bytes[1] === 0x01 || bytes[1] === 0x5e || bytes[1] === 0x9c || bytes[1] === 0xda)) {
    // Zlib header
    if (((bytes[0]! << 8) | bytes[1]!) % 31 !== 0) return null;
    if (bytes[1]! & 0x20) return null; // preset dictionary unsupported
    rawStart = 2;
    rawEnd = Math.max(2, bytes.length - 4);
  } else {
    return null;
  }

  const inflated = inflateRaw(bytes, rawStart, rawEnd, maxOut);
  if (!inflated || inflated.length === 0) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(inflated);
  } catch {
    return null;
  }
}
