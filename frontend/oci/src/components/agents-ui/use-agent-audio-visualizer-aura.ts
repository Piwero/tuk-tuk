import { useEffect, useRef, useState, useCallback } from "react";
import {
  type AnimationPlaybackControlsWithThen,
  type ValueAnimationTransition,
  animate,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
} from "motion/react";

/** The states the visualizer animates. Same names as `AgentState` in @livekit/components-react. */
export type AgentState =
  | "disconnected"
  | "connecting"
  | "initializing"
  | "listening"
  | "thinking"
  | "speaking"
  | "idle"
  | "failed"
  | "pre-connect-buffering";

const DEFAULT_SPEED = 10;
const DEFAULT_AMPLITUDE = 2;
const DEFAULT_FREQUENCY = 0.5;
const DEFAULT_SCALE = 0.2;
const DEFAULT_BRIGHTNESS = 1.5;
const DEFAULT_TRANSITION: ValueAnimationTransition = { duration: 0.5, ease: "easeOut" };
/** Reduced motion: state changes snap to their target (no tween) and the shader's clock runs at
 * one slow, constant rate. States stay distinguishable through scale, amplitude, frequency and
 * brightness; only the pulsing, speed ramps and volume jitter go away. */
const REDUCED_SPEED = 3;
const INSTANT_TRANSITION: ValueAnimationTransition = { duration: 0 };
const DEFAULT_PULSE_TRANSITION: ValueAnimationTransition = {
  duration: 0.35,
  ease: "easeOut",
  repeat: Infinity,
  repeatType: "mirror",
};

function useAnimatedValue<T>(initialValue: T) {
  const [value, setValue] = useState(initialValue);
  const motionValue = useMotionValue(initialValue);
  const controlsRef = useRef<AnimationPlaybackControlsWithThen | null>(null);
  useMotionValueEvent(motionValue, "change", (value) => setValue(value as T));

  const animateFn = useCallback(
    (targetValue: T | T[], transition: ValueAnimationTransition) => {
      controlsRef.current = animate(motionValue, targetValue, transition);
    },
    [motionValue],
  );

  return { value, motionValue, controls: controlsRef, animate: animateFn };
}

export function useAgentAudioVisualizerAura(state: AgentState | undefined, volumeProp?: number) {
  const reduceMotion = useReducedMotion() ?? false;
  const [speed, setSpeed] = useState(DEFAULT_SPEED);
  const {
    value: scale,
    animate: animateScale,
    motionValue: scaleMotionValue,
  } = useAnimatedValue(DEFAULT_SCALE);
  const { value: amplitude, animate: animateAmplitude } = useAnimatedValue(DEFAULT_AMPLITUDE);
  const { value: frequency, animate: animateFrequency } = useAnimatedValue(DEFAULT_FREQUENCY);
  const { value: brightness, animate: animateBrightness } = useAnimatedValue(DEFAULT_BRIGHTNESS);

  const volume = volumeProp ?? 0;

  useEffect(() => {
    // Pulses become their midpoint; everything else snaps instead of easing.
    const move = reduceMotion ? INSTANT_TRANSITION : DEFAULT_TRANSITION;
    const pulse = (from: number, to: number) =>
      reduceMotion
        ? animateBrightness((from + to) / 2, INSTANT_TRANSITION)
        : animateBrightness([from, to], DEFAULT_PULSE_TRANSITION);
    const speedFor = (normal: number) => (reduceMotion ? REDUCED_SPEED : normal);
    switch (state) {
      case "idle":
      case "failed":
      case "disconnected":
        setSpeed(speedFor(10));
        animateScale(0.2, move);
        animateAmplitude(1.2, move);
        animateFrequency(0.4, move);
        animateBrightness(1.0, move);
        return;
      case "listening":
      case "pre-connect-buffering":
        setSpeed(speedFor(20));
        animateScale(
          0.3,
          reduceMotion ? INSTANT_TRANSITION : { type: "spring", duration: 1.0, bounce: 0.35 },
        );
        animateAmplitude(1.0, move);
        animateFrequency(0.7, move);
        pulse(1.5, 2.0);
        return;
      case "thinking":
      case "connecting":
      case "initializing":
        setSpeed(speedFor(30));
        animateScale(0.3, move);
        animateAmplitude(0.5, move);
        animateFrequency(1, move);
        pulse(0.5, 2.5);
        return;
      case "speaking":
        setSpeed(speedFor(70));
        animateScale(0.3, move);
        animateAmplitude(0.75, move);
        animateFrequency(1.25, move);
        animateBrightness(1.5, move);
        return;
    }
  }, [state, reduceMotion, animateScale, animateAmplitude, animateFrequency, animateBrightness]);

  useEffect(() => {
    if (!reduceMotion && state === "speaking" && volume > 0 && !scaleMotionValue.isAnimating()) {
      animateScale(0.2 + 0.2 * volume, { duration: 0 });
    }
  }, [
    state,
    reduceMotion,
    volume,
    scaleMotionValue,
    animateScale,
    animateAmplitude,
    animateFrequency,
    animateBrightness,
  ]);

  return {
    speed,
    scale,
    amplitude,
    frequency,
    brightness,
  };
}
