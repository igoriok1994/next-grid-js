/** A file inside a ZIP archive. Names use forward slashes and UTF-8. */
export interface ZipEntry {
    readonly name: string;
    readonly data: Uint8Array;
}

/** Compresses with raw DEFLATE, or returns null when the platform cannot. */
export type Deflate = (data: Uint8Array) => Promise<Uint8Array | null>;

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
/** Bit 11: names are UTF-8. */
const UTF8_NAMES = 0x0800;
const STORED = 0;
const DEFLATED = 8;
/** 1980-01-01 00:00, the earliest DOS date, so the same input gives the same bytes. */
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const MAX_UINT32 = 0xffff_ffff;

let crcTable: Uint32Array | null = null;

/** CRC-32 as ZIP uses it (polynomial 0xEDB88320). */
export function crc32(data: Uint8Array): number {
    if (!crcTable) {
        crcTable = new Uint32Array(256);
        for (let index = 0; index < 256; index++) {
            let value = index;
            for (let bit = 0; bit < 8; bit++)
                value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
            crcTable[index] = value >>> 0;
        }
    }
    let crc = 0xffff_ffff;
    for (let index = 0; index < data.length; index++)
        crc = crcTable[(crc ^ data[index]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffff_ffff) >>> 0;
}

/**
 * Raw DEFLATE through the browser's `CompressionStream`. Browsers without `deflate-raw` give
 * null, and the archive stores the entry instead.
 */
export const browserDeflate: Deflate = async (data) => {
    const Stream = (globalThis as { CompressionStream?: typeof CompressionStream })
        .CompressionStream;
    if (typeof Stream !== 'function') return null;
    let stream: CompressionStream;
    try {
        stream = new Stream('deflate-raw' as CompressionFormat);
    } catch {
        return null;
    }
    const compressed = new Blob([data as BlobPart]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(compressed).arrayBuffer());
};

/**
 * Builds a ZIP archive without ZIP64, so entries and the archive must stay under 4 GiB. Each
 * entry is deflated when that makes it smaller.
 */
export async function createZip(
    entries: readonly Readonly<ZipEntry>[],
    deflate: Deflate | null = browserDeflate,
): Promise<Uint8Array> {
    if (entries.length > 0xffff) throw new RangeError('ZIP entry limit exceeded');
    const encoder = new TextEncoder();
    const parts: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;
    for (const entry of entries) {
        const name = encoder.encode(entry.name);
        const crc = crc32(entry.data);
        const packed = deflate ? await deflate(entry.data) : null;
        const useDeflate = packed !== null && packed.length < entry.data.length;
        const body = useDeflate ? packed : entry.data;
        if (entry.data.length > MAX_UINT32 || offset > MAX_UINT32)
            throw new RangeError('ZIP size limit exceeded');
        const method = useDeflate ? DEFLATED : STORED;

        const local = new DataView(new ArrayBuffer(30));
        local.setUint32(0, LOCAL_HEADER, true);
        local.setUint16(4, 20, true);
        local.setUint16(6, UTF8_NAMES, true);
        local.setUint16(8, method, true);
        local.setUint16(10, DOS_TIME, true);
        local.setUint16(12, DOS_DATE, true);
        local.setUint32(14, crc, true);
        local.setUint32(18, body.length, true);
        local.setUint32(22, entry.data.length, true);
        local.setUint16(26, name.length, true);
        local.setUint16(28, 0, true);
        parts.push(new Uint8Array(local.buffer), name, body);

        const record = new DataView(new ArrayBuffer(46));
        record.setUint32(0, CENTRAL_HEADER, true);
        record.setUint16(4, 20, true);
        record.setUint16(6, 20, true);
        record.setUint16(8, UTF8_NAMES, true);
        record.setUint16(10, method, true);
        record.setUint16(12, DOS_TIME, true);
        record.setUint16(14, DOS_DATE, true);
        record.setUint32(16, crc, true);
        record.setUint32(20, body.length, true);
        record.setUint32(24, entry.data.length, true);
        record.setUint16(28, name.length, true);
        record.setUint32(42, offset, true);
        central.push(new Uint8Array(record.buffer), name);

        offset += 30 + name.length + body.length;
    }
    const directorySize = central.reduce((sum, part) => sum + part.length, 0);
    if (offset + directorySize > MAX_UINT32) throw new RangeError('ZIP size limit exceeded');
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, END_OF_DIRECTORY, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    const all = [...parts, ...central, new Uint8Array(end.buffer)];
    const output = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
    let position = 0;
    for (const part of all) {
        output.set(part, position);
        position += part.length;
    }
    return output;
}
