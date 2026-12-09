/**
 * WOFF → OpenType。fontkit 直接读 WOFF 时，每取一个字形都要重新解压整张表（中文字体一个字形要几百毫秒），
 * 先解压成普通的 OTF/TTF 再交给 fontkit，排一段文字只要几毫秒。
 * inflate 由调用方提供：服务端用 zlib，浏览器用 DecompressionStream。
 */
export async function woffToSfnt(woff: Uint8Array, inflate: (data: Uint8Array) => Uint8Array | Promise<Uint8Array>): Promise<Uint8Array> {
  const src = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
  if (src.getUint32(0) !== 0x774f4646) throw new Error("不是 WOFF 文件");
  const flavor = src.getUint32(4);
  const numTables = src.getUint16(12);
  const tables: { tag: number; sum: number; data: Uint8Array }[] = [];
  for (let i = 0; i < numTables; i++) {
    const o = 44 + i * 20;
    const off = src.getUint32(o + 4);
    const comp = src.getUint32(o + 8);
    const orig = src.getUint32(o + 12);
    const raw = woff.subarray(off, off + comp);
    const data = comp < orig ? await inflate(raw) : raw;
    if (data.length !== orig) throw new Error("WOFF 解压后长度不对");
    tables.push({ tag: src.getUint32(o), sum: src.getUint32(o + 16), data });
  }

  let es = 0;
  while (1 << (es + 1) <= numTables) es++;
  const headLen = 12 + 16 * numTables;
  const total = tables.reduce((n, t) => n + t.data.length + ((4 - (t.data.length % 4)) % 4), headLen);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, flavor);
  dv.setUint16(4, numTables);
  dv.setUint16(6, (1 << es) * 16);
  dv.setUint16(8, es);
  dv.setUint16(10, numTables * 16 - (1 << es) * 16);
  let off = headLen;
  tables.forEach((t, i) => {
    const o = 12 + i * 16;
    dv.setUint32(o, t.tag);
    dv.setUint32(o + 4, t.sum);
    dv.setUint32(o + 8, off);
    dv.setUint32(o + 12, t.data.length);
    out.set(t.data, off);
    off += t.data.length + ((4 - (t.data.length % 4)) % 4);
  });
  return out;
}
