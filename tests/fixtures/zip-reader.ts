import { crc32, inflateRawSync } from 'node:zlib';

/** One file read back from a ZIP archive. */
export interface ReadZipEntry {
    readonly name: string;
    readonly method: number;
    readonly text: string;
}

/**
 * Reads a ZIP archive with Node's zlib, independently of the writer under test: the central
 * directory, each local header, stored and deflated data, sizes and CRC-32.
 */
export function readZip(bytes: Uint8Array): ReadZipEntry[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = bytes.length - 22;
    if (view.getUint32(end, true) !== 0x06054b50) throw new Error('Missing end of directory');
    const count = view.getUint16(end + 10, true);
    let position = view.getUint32(end + 16, true);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const entries: ReadZipEntry[] = [];
    for (let index = 0; index < count; index++) {
        if (view.getUint32(position, true) !== 0x02014b50) throw new Error('Bad central header');
        const method = view.getUint16(position + 10, true);
        const crc = view.getUint32(position + 16, true);
        const packedSize = view.getUint32(position + 20, true);
        const size = view.getUint32(position + 24, true);
        const nameLength = view.getUint16(position + 28, true);
        const offset = view.getUint32(position + 42, true);
        const name = decoder.decode(bytes.subarray(position + 46, position + 46 + nameLength));
        if (view.getUint32(offset, true) !== 0x04034b50) throw new Error('Bad local header');
        const localName = view.getUint16(offset + 26, true);
        const localExtra = view.getUint16(offset + 28, true);
        const start = offset + 30 + localName + localExtra;
        const packed = bytes.subarray(start, start + packedSize);
        if (method !== 0 && method !== 8) throw new Error(`Unknown method ${method}`);
        const data = method === 0 ? packed : new Uint8Array(inflateRawSync(packed));
        if (data.length !== size) throw new Error(`${name}: size mismatch`);
        if (crc32(data) !== crc) throw new Error(`${name}: CRC mismatch`);
        entries.push({ name, method, text: decoder.decode(data) });
        position += 46 + nameLength;
    }
    return entries;
}
