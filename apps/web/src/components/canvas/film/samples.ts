import { type SoundRole } from "../graph";
import { decode } from "./media";
function synth(ctx: BaseAudioContext, a: { role: number; len: number; style: string }) {
  const rate = 24000,
    d = a.len;
  const buffer = ctx.createBuffer(1, Math.ceil(rate * d), rate),
    data = buffer.getChannelData(0);
  let last = 0;
  const chords = [
    [50, 57, 61, 66],
    [47, 54, 62, 66],
    [43, 50, 59, 62],
    [45, 52, 59, 61],
  ];
  const mood = a.style === "舒缓" ? -2 : a.style === "律动" ? 3 : 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    if (a.role === 1) {
      const beat = a.style === "舒缓" ? 0.78 : a.style === "律动" ? 0.43 : 0.59;
      const k = Math.floor(t / beat),
        dt = t % beat,
        ch = chords[Math.floor(k / 6) % 4]!,
        phase = (t % (beat * 6)) / (beat * 6);
      let x = 0;
      for (const p of ch) x += Math.sin(6.283185 * 440 * 2 ** ((p + mood - 69) / 12) * t) * 0.057 * Math.sin(phase * Math.PI) ** 0.7;
      const w = 6.283185 * 440 * 2 ** ((ch[[1, 3, 2, 1, 0, 2, 3, 1, 2, 0, 3, 2][k % 12]!]! + 12 + mood - 69) / 12) * dt;
      x += (Math.sin(w) + 0.16 * Math.sin(w * 2.01)) * 0.18 * Math.exp(-dt * 6) * Math.min(1, dt * 80) * Math.min(1, (beat - dt) * 80);
      if (k % 3 === 0) x += Math.sin(320 * dt + 7 * (1 - Math.exp(-dt * 35))) * 0.15 * Math.exp(-dt * 15);
      data[i] = x * Math.min(1, t * 5, (d - t) * 3);
    } else {
      const r = Math.random() * 2 - 1;
      last = last * 0.94 + r * 0.06;
      const u = t / d;
      data[i] =
        a.style === "轻铃"
          ? (Math.sin(4900 * t) + Math.sin(7380 * t) * 0.47) * 0.28 * Math.exp(-u * 5) * Math.min(1, t * 160)
          : a.style === "转场"
            ? last * Math.sin(Math.PI * u) * 1.5
            : (r - last) * 0.26 * Math.exp(-u * 6) * Math.min(1, u * 45);
    }
  }
  return buffer;
}

export async function sample(ctx: BaseAudioContext, role: SoundRole, voice: number, style: string, len: number, line?: number) {
  if (role !== "配音") return synth(ctx, { role: role === "配乐" ? 1 : 2, style, len });
  const buffers = await Promise.all(
    (line === undefined ? [0, 1, 2] : [line % 3]).map((i) => decode("/audio-samples/" + voice + "-" + i + ".wav", ctx)),
  );
  if (buffers.length === 1) return buffers[0]!;
  const joined = ctx.createBuffer(1, ctx.sampleRate * 15, ctx.sampleRate);
  buffers.forEach((b, i) => joined.getChannelData(0).set(b.getChannelData(0).subarray(0, ctx.sampleRate * 5), i * ctx.sampleRate * 5));
  return joined;
}
