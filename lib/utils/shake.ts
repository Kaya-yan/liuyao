'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * 手机摇动检测
 *
 * 约束（决定了下面的实现方式）：
 * - iOS 13+ 必须在用户手势回调中调用 DeviceMotionEvent.requestPermission()，且要求 HTTPS
 * - Android 免授权，但同样要求安全上下文；部分机型 acceleration 为 null，只能用 accelerationIncludingGravity 减重力
 * - 权限被拒后本次会话无法再次弹窗，调用方必须保留按钮入口作为降级
 *
 * 能量模型：每次采样按线性加速度累加能量，帧循环内衰减。
 * 充满一行即触发一次掷币，之后进入冷却；必须等能量回落到低位才能再次充能，
 * 避免一次猛摇连出六爻。
 */

const GRAVITY = 9.81;
/** 低于此线性加速度视为手持噪声 */
const MIN_LINEAR = 2.0;
/** 单次采样能量上限，避免一下猛甩直接充满 */
const MAX_SAMPLE = 25;
/** 采样能量系数 */
const GAIN = 0.12;
/** 充满所需能量 */
const THRESHOLD = 100;
/** 每帧能量衰减 */
const DECAY = 0.975;
/** 触发后的冷却时间 */
const COOLDOWN_MS = 900;
/** 冷却结束后需回落到此值以下才能再次充能 */
const LOW_WATER = 12;
/** 进度上报节流，避免每帧重渲染整页 */
const UPDATE_EPSILON = 0.03;

export type MotionPermission = 'unknown' | 'granted' | 'denied' | 'unsupported';

export interface ShakePeak {
  x: number;
  y: number;
  z: number;
}

interface RequestableDeviceMotionEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export function isDeviceMotionSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.DeviceMotionEvent !== 'undefined';
}

/** 是否需要显式授权（iOS）。Android 等返回 false，可直接监听。 */
export function needsMotionPermission(): boolean {
  if (!isDeviceMotionSupported()) return false;
  const ctor = window.DeviceMotionEvent as unknown as RequestableDeviceMotionEvent;
  return typeof ctor.requestPermission === 'function';
}

export type MotionCapability = 'unsupported' | 'auto' | 'prompt';

/**
 * 当前设备的摇一摇能力：
 * - unsupported：桌面或没有传感器接口
 * - auto：可直接监听（Android）
 * - prompt：需要用户点击授权（iOS）
 */
export function getMotionCapability(): MotionCapability {
  if (!isDeviceMotionSupported()) return 'unsupported';
  const isTouch = window.innerWidth < 768 || 'ontouchstart' in window;
  if (!isTouch) return 'unsupported';
  return needsMotionPermission() ? 'prompt' : 'auto';
}

/**
 * 申请运动传感器权限。
 * 注意：iOS 上必须由用户手势（点击）直接触发，否则会被拒绝。
 */
export async function requestMotionPermission(): Promise<MotionPermission> {
  if (!isDeviceMotionSupported()) return 'unsupported';
  const ctor = window.DeviceMotionEvent as unknown as RequestableDeviceMotionEvent;
  if (typeof ctor.requestPermission !== 'function') {
    return 'granted';
  }
  try {
    const state = await ctor.requestPermission();
    return state === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

interface UseShakeToCastOptions {
  /** 是否监听（仅在起卦中、铜钱模式下开启） */
  enabled: boolean;
  /** 暂停充能（例如掷币动画进行中） */
  paused: boolean;
  /** 能量充满时回调，附带触发瞬间的线性加速度峰值 */
  onTrigger: (peak: ShakePeak) => void;
}

/**
 * 摇动充能 Hook。
 * @returns progress 0-1 的充能进度，shaking 当前是否在摇动
 */
export function useShakeToCast({ enabled, paused, onTrigger }: UseShakeToCastOptions) {
  const [progress, setProgress] = useState(0);
  const [shaking, setShaking] = useState(false);

  const energyRef = useRef(0);
  const peakRef = useRef<ShakePeak>({ x: 0, y: 0, z: 0 });
  const armedRef = useRef(true);
  const cooldownUntilRef = useRef(0);
  const lastMotionRef = useRef(0);
  const reportedRef = useRef(0);
  const shakingRef = useRef(false);

  const pausedRef = useRef(paused);
  const triggerRef = useRef(onTrigger);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    triggerRef.current = onTrigger;
  }, [onTrigger]);

  useEffect(() => {
    if (!enabled) return;

    // 重新开始监听时把内部状态清干净（通过 ref，不在渲染期写入）
    energyRef.current = 0;
    armedRef.current = true;
    cooldownUntilRef.current = 0;
    lastMotionRef.current = 0;
    // -1 让首帧一定把进度同步回 React，避免残留上一次的百分比
    reportedRef.current = -1;
    shakingRef.current = false;

    const handleMotion = (event: DeviceMotionEvent) => {
      if (pausedRef.current || !armedRef.current) return;

      const linear = event.acceleration;
      const gravity = event.accelerationIncludingGravity;
      let x = 0;
      let y = 0;
      let z = 0;
      let magnitude = 0;

      if (linear && linear.x !== null && linear.y !== null && linear.z !== null) {
        x = linear.x;
        y = linear.y;
        z = linear.z;
        magnitude = Math.hypot(x, y, z);
      } else if (gravity && gravity.x !== null && gravity.y !== null && gravity.z !== null) {
        x = gravity.x;
        y = gravity.y;
        z = gravity.z;
        // 用合矢量与重力的差近似线性加速度
        magnitude = Math.abs(Math.hypot(x, y, z) - GRAVITY);
      } else {
        return;
      }

      if (magnitude < MIN_LINEAR) return;

      energyRef.current = Math.min(
        THRESHOLD,
        energyRef.current + Math.min(magnitude, MAX_SAMPLE) * GAIN
      );
      peakRef.current = { x, y, z };
      lastMotionRef.current = Date.now();
    };

    let frame = 0;
    const tick = () => {
      if (!pausedRef.current && armedRef.current) {
        energyRef.current *= DECAY;
        if (energyRef.current < 0.5) energyRef.current = 0;

        if (energyRef.current >= THRESHOLD) {
          const peak = peakRef.current;
          energyRef.current = 0;
          armedRef.current = false;
          cooldownUntilRef.current = Date.now() + COOLDOWN_MS;
          triggerRef.current(peak);
        }
      } else if (!armedRef.current && Date.now() > cooldownUntilRef.current) {
        // 冷却结束且能量已回落，重新允许充能
        if (energyRef.current < LOW_WATER) {
          armedRef.current = true;
        }
      }

      const ratio = energyRef.current / THRESHOLD;
      if (Math.abs(ratio - reportedRef.current) > UPDATE_EPSILON || (ratio === 0 && reportedRef.current !== 0)) {
        reportedRef.current = ratio;
        setProgress(ratio);
      }

      const isShakingNow = Date.now() - lastMotionRef.current < 180;
      if (isShakingNow !== shakingRef.current) {
        shakingRef.current = isShakingNow;
        setShaking(isShakingNow);
      }

      frame = requestAnimationFrame(tick);
    };

    window.addEventListener('devicemotion', handleMotion);
    frame = requestAnimationFrame(tick);

    return () => {
      window.removeEventListener('devicemotion', handleMotion);
      cancelAnimationFrame(frame);
    };
  }, [enabled]);

  return { progress, shaking };
}
