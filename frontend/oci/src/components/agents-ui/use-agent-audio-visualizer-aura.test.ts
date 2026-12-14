import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reduced = vi.hoisted(() => ({ value: false }));

vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: () => reduced.value,
}));

import { type AgentState, useAgentAudioVisualizerAura } from "./use-agent-audio-visualizer-aura";

function settled(state: AgentState) {
  return renderHook(() => useAgentAudioVisualizerAura(state));
}

describe("useAgentAudioVisualizerAura with prefers-reduced-motion", () => {
  beforeEach(() => {
    reduced.value = true;
  });

  it("jumps to each state's target values with no tween", async () => {
    const { result } = settled("speaking");
    await waitFor(() => expect(result.current.frequency).toBe(1.25));
    expect(result.current.amplitude).toBe(0.75);
    expect(result.current.scale).toBe(0.3);
  });

  it("holds a static brightness instead of pulsing while listening", async () => {
    const { result } = settled("listening");
    await waitFor(() => expect(result.current.frequency).toBe(0.7));
    expect(result.current.brightness).toBe(1.75);
    await new Promise((r) => setTimeout(r, 450));
    expect(result.current.brightness).toBe(1.75);
  });

  it("still distinguishes states by their shape parameters", async () => {
    const idle = settled("idle");
    const thinking = settled("thinking");
    await waitFor(() => expect(thinking.result.current.frequency).toBe(1));
    await waitFor(() => expect(idle.result.current.frequency).toBe(0.4));
    expect(thinking.result.current.amplitude).not.toBe(idle.result.current.amplitude);
    expect(thinking.result.current.brightness).toBe(1.5);
  });

  it("runs the shader time slowly, and equally for every state", async () => {
    const speaking = settled("speaking");
    const idle = settled("idle");
    expect(speaking.result.current.speed).toBeLessThanOrEqual(5);
    expect(speaking.result.current.speed).toBe(idle.result.current.speed);
  });

  it("ignores live volume so the aura does not jitter", async () => {
    const { result } = renderHook(() => useAgentAudioVisualizerAura("speaking", 1));
    await waitFor(() => expect(result.current.scale).toBe(0.3));
    await new Promise((r) => setTimeout(r, 100));
    expect(result.current.scale).toBe(0.3);
  });
});

describe("useAgentAudioVisualizerAura with motion allowed", () => {
  beforeEach(() => {
    reduced.value = false;
  });

  it("keeps the per-state shader speed", () => {
    expect(settled("speaking").result.current.speed).toBe(70);
    expect(settled("idle").result.current.speed).toBe(10);
  });
});
