export function wav(samples: Float32Array) {
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2));
  function ascii(offset: number, value: string) {
    for (let i = 0; i < value.length; i++) data.setUint8(offset + i, value.charCodeAt(i));
  }
  ascii(0, "RIFF");
  data.setUint32(4, data.byteLength - 8, true);
  ascii(8, "WAVEfmt ");
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, 16000, true);
  data.setUint32(28, 32000, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  ascii(36, "data");
  data.setUint32(40, samples.length * 2, true);
  samples.forEach((value, i) =>
    data.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(value * 32768))), true),
  );
  return new Blob([data], { type: "audio/wav" });
}

export async function record(done: (audio: Blob | null) => void, signal: AbortSignal) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  if (signal.aborted) {
    release();
    return;
  }
  try {
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    const stop = () => {
      if (recorder.state !== "inactive") recorder.stop();
      release();
    };
    recorder.onstop = async () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      release();
      if (signal.aborted) return;
      try {
        const context = new OfflineAudioContext(1, 960000, 16000);
        const decoded = await context.decodeAudioData(await new Blob(chunks).arrayBuffer());
        const source = context.createBufferSource();
        source.buffer = decoded;
        source.connect(context.destination);
        source.start();
        const mono = await context.startRendering();
        if (!signal.aborted) done(wav(mono.getChannelData(0).slice(0, decoded.length)));
      } catch {
        done(null);
      }
    };
    recorder.start();
    const timer = setTimeout(stop, 60000);
    signal.addEventListener("abort", stop, { once: true });
    return stop;
  } catch (error) {
    release();
    throw error;
  }
}
