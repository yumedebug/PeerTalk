import { useEffect, useRef, useState } from "react";

export interface SpeakerSource {
  id: string;
  stream: MediaStream | null;
  /** ミュート中の参加者は発言者として扱わない。 */
  muted: boolean;
  epoch: number;
}

/**
 * 各参加者の音声レベルを解析し、発言中の参加者 ID を返します。
 * WebAudio の AnalyserNode をミュートせず (destination へは接続しない)
 * 使うため、音声が二重に再生されることはありません。
 */
export function useActiveSpeaker(sources: SpeakerSource[]): Set<string> {
  const [speaking, setSpeaking] = useState<Set<string>>(() => new Set());
  const contextRef = useRef<AudioContext | null>(null);
  const key = sources
    .map((source) => `${source.id}:${source.stream?.id ?? ""}:${source.epoch}:${source.muted ? 1 : 0}`)
    .join("|");

  useEffect(() => {
    const AudioContextClass =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioContextClass) return;

    let context = contextRef.current;
    if (!context || context.state === "closed") {
      context = new AudioContextClass();
      contextRef.current = context;
    }
    const activeContext = context;

    const resume = () => {
      if (activeContext.state === "suspended") {
        void activeContext.resume().catch(() => undefined);
      }
    };
    resume();
    window.addEventListener("pointerdown", resume);

    const analysers = new Map<
      string,
      { analyser: AnalyserNode; data: Float32Array; lastHeard: number }
    >();
    const nodes: MediaStreamAudioSourceNode[] = [];

    for (const source of sources) {
      if (
        source.muted ||
        !source.stream ||
        !source.stream.getAudioTracks().some((track) => track.readyState === "live")
      ) {
        continue;
      }
      try {
        const node = activeContext.createMediaStreamSource(source.stream);
        const analyser = activeContext.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.65;
        node.connect(analyser);
        nodes.push(node);
        analysers.set(source.id, {
          analyser,
          data: new Float32Array(analyser.fftSize),
          lastHeard: 0,
        });
      } catch {
        // すでに閉じたストリームなどは無視する。
      }
    }

    if (analysers.size === 0) {
      setSpeaking((previous) => (previous.size === 0 ? previous : new Set()));
      return () => {
        window.removeEventListener("pointerdown", resume);
      };
    }

    const timer = window.setInterval(() => {
      const now = performance.now();
      const next = new Set<string>();
      for (const [id, entry] of analysers) {
        entry.analyser.getFloatTimeDomainData(entry.data);
        let sum = 0;
        for (const sample of entry.data) sum += sample * sample;
        const rms = Math.sqrt(sum / entry.data.length);
        if (rms > 0.012) entry.lastHeard = now;
        // 発話直後の小さな間で枠がチラつかないよう 700ms 保持する。
        if (now - entry.lastHeard < 700) next.add(id);
      }
      setSpeaking((previous) => {
        if (previous.size !== next.size) return next;
        for (const id of next) {
          if (!previous.has(id)) return next;
        }
        return previous;
      });
    }, 160);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", resume);
      for (const node of nodes) {
        try {
          node.disconnect();
        } catch {
          /* already disconnected */
        }
      }
    };
  }, [key]);

  useEffect(() => {
    return () => {
      const context = contextRef.current;
      contextRef.current = null;
      if (context && context.state !== "closed") {
        void context.close().catch(() => undefined);
      }
    };
  }, []);

  return speaking;
}
