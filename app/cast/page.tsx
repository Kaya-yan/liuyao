'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useDivinationStore } from '@/stores/divination';
import { YaoValue } from '@/types/hexagram';
import { CastingMethod } from '@/types/divination';
import { createEntropyData, castCoins, generateSeed } from '@/lib/engine/entropy';
import { calculateBazi, getDayTiangan } from '@/lib/engine/bazi';
import { calculateTrueSolarTime } from '@/lib/engine/solar-time';
import { generateHexagram } from '@/lib/engine/hexagram-generator';
import { generateInterpretation } from '@/lib/engine/interpretation';
import { hashString } from '@/lib/utils/cn';
import { playCoinSound, playBellSound, hapticLight } from '@/lib/utils/sound';
import CoinToss, { CoinFaces } from '@/components/CoinToss';
import {
  getMotionCapability,
  requestMotionPermission,
  useShakeToCast,
  MotionPermission,
  ShakePeak,
} from '@/lib/utils/shake';

type CastStatus = 'selecting' | 'preparing' | 'casting' | 'done';

const LINE_NAMES = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];

/** 太极图累计旋转多少弧度生成一爻（120°） */
const TRIGGER_ANGLE = 2.09;

function getYaoTypeName(value: YaoValue): string {
  switch (value) {
    case 6: return '老阴 ▇╌▇';
    case 7: return '少阳 ▇▇▇';
    case 8: return '少阴 ▇╌▇';
    case 9: return '老阳 ▇▇▇';
  }
}

function isChangingYao(value: YaoValue): boolean {
  return value === 6 || value === 9;
}

export default function CastPage() {
  const router = useRouter();
  const store = useDivinationStore();

  const [method, setMethod] = useState<CastingMethod | null>(null);
  const [status, setStatus] = useState<CastStatus>('selecting');
  const [currentLine, setCurrentLine] = useState(0);
  const [lines, setLines] = useState<YaoValue[]>([]);
  const [coinResults, setCoinResults] = useState<CoinFaces | null>(null);
  const [tossCount, setTossCount] = useState(0);
  // 能力在首次渲染时判定一次：桌面/无传感器 = unsupported，Android = auto，iOS = prompt
  const [motionCapability] = useState(getMotionCapability);
  const [motionGrant, setMotionGrant] = useState<MotionPermission>('unknown');
  const [isAnimating, setIsAnimating] = useState(false);
  const isAnimatingRef = useRef(false);
  const [showResult, setShowResult] = useState(false);
  const [lastLineInfo, setLastLineInfo] = useState<{ name: string; type: string; isChanging: boolean } | null>(null);
  const linesRef = useRef<YaoValue[]>([]);
  const pendingTimers = useRef<ReturnType<typeof setTimeout>[]>([]);

  // 太极图相关
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rotationRef = useRef(0);
  const lastAngleRef = useRef(0);
  const isDraggingRef = useRef(false);
  const velocityRef = useRef(0);
  const lastTimeRef = useRef(0);
  const accumulatedRotationRef = useRef(0);

  // Detect mobile synchronously to avoid stale state timing issue
  const isMobileRef = useRef(typeof window !== 'undefined' && (window.innerWidth < 768 || 'ontouchstart' in window));

  useEffect(() => {
    if (!method) {
      setMethod(isMobileRef.current ? 'coin' : 'taiji');
    }
  }, [method]);

  // Clean up pending timers on unmount
  useEffect(() => {
    const timers = pendingTimers.current;
    return () => {
      timers.forEach(clearTimeout);
    };
  }, []);

  // 太极图 Canvas —— 按设备像素比渲染，避免高分屏被放大后发糊
  useEffect(() => {
    if (method !== 'taiji' || status !== 'casting') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let size = 0;

    const resize = () => {
      const cssSize = Math.max(220, Math.min(window.innerWidth - 48, 360));
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      size = cssSize;
      canvas.width = Math.round(cssSize * dpr);
      canvas.height = Math.round(cssSize * dpr);
      canvas.style.width = `${cssSize}px`;
      canvas.style.height = `${cssSize}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    // 先天八卦：乾兑离震巽坎艮坤，数组为自初爻到上爻的阴阳（1=阳）
    const TRIGRAM_PATTERNS = [
      [1, 1, 1], [1, 1, 0], [1, 0, 1], [1, 0, 0],
      [0, 1, 1], [0, 1, 0], [0, 0, 1], [0, 0, 0],
    ];

    const drawRoundBar = (x: number, y: number, w: number, h: number) => {
      const r = h / 2;
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(x + r, y + h);
      ctx.arc(x + r, y + r, r, Math.PI / 2, -Math.PI / 2);
      ctx.closePath();
      ctx.fill();
    };

    const drawTaiji = (rotation: number, progress: number, active: boolean) => {
      const cx = size / 2;
      const cy = size / 2;
      const R = size * 0.295;
      ctx.clearRect(0, 0, size, size);

      // 外光晕
      const halo = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, R * 1.8);
      halo.addColorStop(0, 'rgba(201, 168, 76, 0.10)');
      halo.addColorStop(1, 'rgba(201, 168, 76, 0)');
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.8, 0, Math.PI * 2);
      ctx.fillStyle = halo;
      ctx.fill();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rotation);

      const yang = ctx.createRadialGradient(0, 0, R * 0.1, 0, 0, R);
      yang.addColorStop(0, '#f8f0dd');
      yang.addColorStop(1, '#dccbaa');
      const yin = ctx.createRadialGradient(0, 0, R * 0.1, 0, 0, R);
      yin.addColorStop(0, '#232334');
      yin.addColorStop(1, '#0b0b14');

      // 右半为阳
      ctx.beginPath();
      ctx.arc(0, 0, R, -Math.PI / 2, Math.PI / 2);
      ctx.closePath();
      ctx.fillStyle = yang;
      ctx.fill();

      // 左半为阴
      ctx.beginPath();
      ctx.arc(0, 0, R, Math.PI / 2, -Math.PI / 2);
      ctx.closePath();
      ctx.fillStyle = yin;
      ctx.fill();

      // 阴鱼头（上）与阳鱼头（下）构成 S 曲线
      ctx.beginPath();
      ctx.arc(0, -R / 2, R / 2, 0, Math.PI * 2);
      ctx.fillStyle = yin;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, R / 2, R / 2, 0, Math.PI * 2);
      ctx.fillStyle = yang;
      ctx.fill();

      // 阴阳眼：必须落在异色鱼头上，同色等于没画
      ctx.beginPath();
      ctx.arc(0, -R / 2, R * 0.1, 0, Math.PI * 2);
      ctx.fillStyle = '#f4ead2';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, R / 2, R * 0.1, 0, Math.PI * 2);
      ctx.fillStyle = '#0d0d16';
      ctx.fill();

      // 金描边
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, Math.PI * 2);
      ctx.strokeStyle = active ? 'rgba(232, 212, 139, 0.95)' : 'rgba(201, 168, 76, 0.8)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.restore();

      // 八卦：矢量三爻，随旋转做轻微视差
      const barW = R * 0.2;
      const barH = Math.max(1.6, R * 0.028);
      const barGap = R * 0.06;
      const rTri = R * 1.28;
      ctx.fillStyle = 'rgba(201, 168, 76, 0.42)';
      for (let i = 0; i < 8; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / 8 + rotation * 0.12;
        ctx.save();
        ctx.translate(cx + Math.cos(angle) * rTri, cy + Math.sin(angle) * rTri);
        ctx.rotate(angle + Math.PI / 2);
        const pattern = TRIGRAM_PATTERNS[i];
        for (let b = 0; b < 3; b++) {
          const y = (1 - b) * barGap;
          if (pattern[b] === 1) {
            drawRoundBar(-barW / 2, y - barH / 2, barW, barH);
          } else {
            const seg = barW * 0.42;
            drawRoundBar(-barW / 2, y - barH / 2, seg, barH);
            drawRoundBar(barW / 2 - seg, y - barH / 2, seg, barH);
          }
        }
        ctx.restore();
      }

      // 120° 进度弧：转满即生一爻
      const rp = R * 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, rp, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(201, 168, 76, 0.08)';
      ctx.lineWidth = 3;
      ctx.stroke();

      if (progress > 0.001) {
        ctx.beginPath();
        ctx.arc(cx, cy, rp, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 / 3) * progress);
        ctx.strokeStyle = 'rgba(201, 168, 76, 0.85)';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.lineCap = 'butt';
      }
    };

    let animId: number;
    const animate = () => {
      if (!isDraggingRef.current) {
        rotationRef.current += velocityRef.current;
        velocityRef.current *= 0.985;
        if (Math.abs(velocityRef.current) < 0.0006) velocityRef.current = 0;
      }
      const progress = Math.min(1, accumulatedRotationRef.current / TRIGGER_ANGLE);
      drawTaiji(rotationRef.current, progress, isDraggingRef.current);
      animId = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
    };
  }, [method, status]);


  // Use refs for store values to avoid stale closures
  const storeRef = useRef(store);

  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  const finishCasting = useCallback((allLines: YaoValue[]) => {
    try {
      const s = storeRef.current;
      const result = generateHexagram(allLines);
      const solarTime = calculateTrueSolarTime(
        s.birthDateTime || new Date(),
        s.longitude || 120
      );
      const bazi = calculateBazi(solarTime);
      const dayTiangan = getDayTiangan(bazi);

      const interpretation = generateInterpretation({
        hexagram: result.benGua,
        bianGua: result.bianGua,
        lines: allLines,
        changingLines: result.changingLines,
        category: s.category || 'zonghe',
        gender: s.gender || 'male',
        bazi,
        dayTiangan,
      });

      s.setResults(result.benGua, result.bianGua, bazi);
      s.setInterpretation(interpretation);
      allLines.forEach((v, i) => {
        s.addLine({
          value: v,
          isYang: v === 7 || v === 9,
          isChanging: v === 6 || v === 9,
          lineIndex: i,
        });
      });

      setShowResult(true);
    } catch (err) {
      console.error('起卦失败:', err);
      setShowResult(true);
    }
  }, []);

  // 一爻落定：推进爻位、播声、必要时收束成卦
  const commitLine = useCallback((lineValue: { value: YaoValue; coins: [number, number, number] }) => {
    linesRef.current = [...linesRef.current, lineValue.value];
    setLines([...linesRef.current]);
    setCurrentLine(linesRef.current.length);
    setLastLineInfo({
      name: LINE_NAMES[linesRef.current.length - 1],
      type: getYaoTypeName(lineValue.value),
      isChanging: isChangingYao(lineValue.value),
    });
    isAnimatingRef.current = false;
    setIsAnimating(false);
    playCoinSound();

    if (linesRef.current.length === 6) {
      playBellSound();
      const finishTimer = setTimeout(() => finishCasting(linesRef.current), 1200);
      pendingTimers.current.push(finishTimer);
    }
  }, [finishCasting]);

  const pendingCoinRef = useRef<{ value: YaoValue; coins: [number, number, number] } | null>(null);

  const generateOneLine = useCallback((motion: ShakePeak | null = null) => {
    const lineIndex = linesRef.current.length;
    if (lineIndex >= 6 || isAnimatingRef.current) return;

    isAnimatingRef.current = true;
    setIsAnimating(true);
    const s = storeRef.current;
    const entropy = createEntropyData(
      hashString(s.birthDateTime?.toISOString() || ''),
      s.latitude,
      s.longitude
    );
    entropy.timestampMs = Date.now() + lineIndex;
    entropy.touchAngle = rotationRef.current;
    entropy.touchDuration = accumulatedRotationRef.current;
    if (motion) {
      // 摇动的加速度峰值参与种子：摇得越猛，输入熵越不同
      entropy.motionX = motion.x;
      entropy.motionY = motion.y;
      entropy.motionZ = motion.z;
    }

    const seed = generateSeed(entropy);
    const lineValue = castCoins(seed, lineIndex);

    if (method === 'coin') {
      // 先掷出铜钱，落定回调里才提交这一爻
      pendingCoinRef.current = lineValue;
      setCoinResults(lineValue.coins);
      setTossCount((count) => count + 1);
    } else {
      // 太极图模式没有铜钱舞台，短暂停顿后直接落爻
      const timer = setTimeout(() => commitLine(lineValue), 400);
      pendingTimers.current.push(timer);
    }
  }, [commitLine, method]);

  const handleCoinSettled = useCallback(() => {
    const lineValue = pendingCoinRef.current;
    if (!lineValue) return;
    pendingCoinRef.current = null;
    commitLine(lineValue);
  }, [commitLine]);

  const handleShakeTrigger = useCallback((peak: ShakePeak) => {
    hapticLight();
    generateOneLine(peak);
  }, [generateOneLine]);

  // 能力 → 状态推导：无需授权或已授权即开启摇一摇
  const shakeEnabled = motionCapability === 'auto' || motionGrant === 'granted';
  const motionPermission: MotionPermission =
    motionCapability === 'unsupported'
      ? 'unsupported'
      : motionGrant !== 'unknown'
        ? motionGrant
        : motionCapability === 'auto'
          ? 'granted'
          : 'unknown';

  const { progress: shakeProgress, shaking } = useShakeToCast({
    enabled: shakeEnabled && status === 'casting' && method === 'coin',
    paused: isAnimating,
    onTrigger: handleShakeTrigger,
  });

  const handleEnableShake = useCallback(async () => {
    const state = await requestMotionPermission();
    setMotionGrant(state);
    if (state === 'granted') hapticLight();
  }, []);


  const handleTaijiPointerDown = useCallback((e: React.PointerEvent) => {
    isDraggingRef.current = true;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    lastAngleRef.current = Math.atan2(e.clientY - (rect.top + rect.height / 2), e.clientX - (rect.left + rect.width / 2));
    lastTimeRef.current = Date.now();
    velocityRef.current = 0;
  }, []);

  const handleTaijiPointerMove = useCallback((e: React.PointerEvent) => {
    if (!isDraggingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const angle = Math.atan2(e.clientY - (rect.top + rect.height / 2), e.clientX - (rect.left + rect.width / 2));
    let delta = angle - lastAngleRef.current;
    if (delta > Math.PI) delta -= 2 * Math.PI;
    if (delta < -Math.PI) delta += 2 * Math.PI;

    rotationRef.current += delta;
    accumulatedRotationRef.current += Math.abs(delta);
    lastAngleRef.current = angle;

    const now = Date.now();
    const dt = now - lastTimeRef.current;
    if (dt > 0) velocityRef.current = delta / dt * 16;
    lastTimeRef.current = now;

    if (accumulatedRotationRef.current >= TRIGGER_ANGLE && linesRef.current.length < 6 && !isAnimatingRef.current) {
      accumulatedRotationRef.current = 0;
      generateOneLine();
    }
  }, [generateOneLine]);

  const handleTaijiPointerUp = useCallback(() => {
    isDraggingRef.current = false;
  }, []);

  const renderLine = (value: YaoValue | undefined, index: number, isActive: boolean) => {
    const isYang = value === 7 || value === 9;
    const isChanging = value === 6 || value === 9;

    return (
      <div
        key={index}
        className={`flex items-center justify-center gap-1 h-4 transition-all duration-500 ${
          isActive ? 'animate-line-appear' : ''
        } ${isChanging ? 'animate-pulse-glow rounded' : ''}`}
        style={{ animationDelay: `${index * 100}ms` }}
      >
        {value === undefined ? (
          <div className="flex gap-2">
            <div className="w-10 h-1 bg-[#3a3a4e] rounded" />
            <div className="w-10 h-1 bg-[#3a3a4e] rounded" />
          </div>
        ) : isYang ? (
          <div className={`w-24 h-1.5 rounded ${isChanging ? 'bg-gold' : 'bg-[#d4a843]'}`} />
        ) : (
          <div className="flex gap-3">
            <div className={`w-9 h-1.5 rounded ${isChanging ? 'bg-gold' : 'bg-[#d4a843]'}`} />
            <div className={`w-9 h-1.5 rounded ${isChanging ? 'bg-gold' : 'bg-[#d4a843]'}`} />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 py-12 bg-gradient-to-b from-[#0a0a14] via-[#0f0f1a] to-[#0a0a14]">
      {/* 选择起卦方式 */}
      {status === 'selecting' && (
        <div className="glass-card p-8 w-full max-w-md animate-fade-in text-center">
          <h2 className="text-xl font-serif text-gold mb-2">选择起卦方式</h2>
          <p className="text-xs text-[#706850] mb-6">不同方式采集不同维度的熵值，卦象由天地人三才共同感应</p>

          <div className="space-y-4">
            <button
              onClick={() => { setMethod('coin'); setStatus('preparing'); }}
              className="w-full glass-card p-5 flex items-center gap-4 text-left transition-transform hover:scale-[1.02] hover:border-gold/40"
            >
              <span className="text-3xl">🪙</span>
              <div>
                <div className="font-medium text-foreground">摇铜钱</div>
                <div className="text-xs text-[#706850]">模拟三枚铜钱投掷，以手气感召天意</div>
              </div>
            </button>

            <button
              onClick={() => { setMethod('taiji'); setStatus('preparing'); }}
              className="w-full glass-card p-5 flex items-center gap-4 text-left transition-transform hover:scale-[1.02] hover:border-gold/40"
            >
              <span className="text-3xl">☯</span>
              <div>
                <div className="font-medium text-foreground">太极图旋转</div>
                <div className="text-xs text-[#706850]">转动太极图，以旋转之气感召卦象</div>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* 静心准备 */}
      {status === 'preparing' && (
        <div className="glass-card p-8 w-full max-w-md animate-fade-in text-center">
          <div className="mb-6">
            <div className="w-20 h-20 mx-auto mb-4 rounded-full bg-gold/5 flex items-center justify-center animate-pulse-glow" aria-hidden="true">
              <span className="text-3xl">☯</span>
            </div>
            <h2 className="text-xl font-serif text-gold mb-3">请静心</h2>
            <p className="text-sm text-[#a09880] leading-relaxed mb-2">
              在心中默念您想问的事情
            </p>
            <p className="text-xs text-[#807060]">
              心诚则灵，意念专一方能感召天意
            </p>
          </div>
          <button
            onClick={() => { hapticLight(); setStatus('casting'); }}
            className="btn-primary w-full py-3"
          >
            我已准备好了
          </button>
        </div>
      )}

      {/* 起卦中 */}
      {status === 'casting' && (
        <div className="w-full max-w-md animate-fade-in text-center">
          {/* 用户的问题 */}
          {store.question && (
            <div className="glass-card px-4 py-2.5 mb-4 text-sm text-[#c0b090] font-serif">
              &ldquo;{store.question}&rdquo;
            </div>
          )}
          {/* 进度 */}
          <div className="mb-6">
            <div className="text-sm text-[#a09880] mb-2">
              {currentLine < 6 ? `第 ${currentLine + 1} 爻 / 共 6 爻` : '卦成！'}
            </div>
            <div className="flex justify-center gap-1">
              {Array.from({ length: 6 }, (_, i) => (
                <div
                  key={i}
                  className={`w-8 h-1 rounded-full transition-all ${
                    i < currentLine ? 'bg-gold' : 'bg-[#1a1a2e]'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* 卦象预览 */}
          <div className="glass-card p-6 mb-4 flex flex-col items-center gap-2">
            {Array.from({ length: 6 }, (_, i) => {
              const reversedIndex = 5 - i;
              return renderLine(lines[reversedIndex], reversedIndex, lines[reversedIndex] !== undefined);
            })}
          </div>

          {/* 最新一爻信息 */}
          {lastLineInfo && currentLine > 0 && currentLine <= 6 && (
            <div className={`glass-card px-4 py-2 mb-6 text-center animate-fade-in ${
              lastLineInfo.isChanging ? 'border-gold/30' : ''
            }`}>
              <span className="text-xs text-[#807060]">{lastLineInfo.name}</span>
              <span className="text-xs text-[#807060] mx-2">·</span>
              <span className={`text-xs ${lastLineInfo.isChanging ? 'text-gold' : 'text-[#a09880]'}`}>
                {lastLineInfo.type}
              </span>
              {lastLineInfo.isChanging && (
                <>
                  <span className="text-xs text-[#807060] mx-2">·</span>
                  <span className="text-xs text-gold">此为变爻，将生变化</span>
                </>
              )}
            </div>
          )}

          {/* 铜钱模式 */}
          {method === 'coin' && currentLine < 6 && (
            <div className="space-y-3">
              <CoinToss
                faces={coinResults}
                tossId={tossCount}
                shaking={shaking}
                energy={shakeProgress}
                onSettled={handleCoinSettled}
              />

              {shakeEnabled && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#807060]">
                      {isAnimating ? '铜钱落地…' : '摇动手机，蓄满即掷'}
                    </span>
                    <span className="text-gold/70 tabular-nums">{Math.round(shakeProgress * 100)}%</span>
                  </div>
                  <div className="h-1 rounded-full bg-[#1a1a2e] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-gold-dark via-gold to-gold-light transition-[width] duration-100"
                      style={{ width: `${Math.round(shakeProgress * 100)}%` }}
                    />
                  </div>
                </div>
              )}

              {!shakeEnabled && motionPermission === 'unknown' && (
                <button
                  onClick={handleEnableShake}
                  className="btn-ghost w-full py-3 text-sm min-h-[44px]"
                >
                  开启手机摇一摇
                </button>
              )}

              {motionPermission === 'denied' && (
                <p className="text-xs text-[#807060]">
                  未获得运动传感器权限，可直接点击下方按钮起卦
                </p>
              )}

              <button
                onClick={() => { hapticLight(); generateOneLine(); }}
                disabled={isAnimating}
                className={`${shakeEnabled ? 'btn-ghost py-3 text-sm' : 'btn-primary py-4 text-lg'} w-full disabled:opacity-50 min-h-[44px]`}
              >
                {isAnimating ? '摇卦中...' : shakeEnabled ? '点一下也行' : '摇一摇'}
              </button>
              <p className="text-xs text-[#807060]">
                {shakeEnabled ? '摇动时默念所问之事，心诚则灵' : '点击按钮，心中默念你的问题'}
              </p>
            </div>
          )}

          {/* 太极图模式 */}
          {method === 'taiji' && currentLine < 6 && (
            <div className="space-y-4">
              <canvas
                ref={canvasRef}
                className="mx-auto cursor-grab active:cursor-grabbing touch-none will-change-transform"
                onPointerDown={handleTaijiPointerDown}
                onPointerMove={handleTaijiPointerMove}
                onPointerUp={handleTaijiPointerUp}
                onPointerLeave={handleTaijiPointerUp}
                role="img"
                aria-label="太极图 - 拖拽旋转以生成卦爻"
              />
              <p className="text-xs text-[#807060]">拖拽旋转太极图，每转120°生成一爻</p>

              <button
                onClick={() => { hapticLight(); generateOneLine(); }}
                disabled={isAnimating}
                className="btn-ghost w-full py-3 text-sm disabled:opacity-50 min-h-[44px]"
              >
                点击直接生成
              </button>
            </div>
          )}

        </div>
      )}

      {/* 卦成动画 — 在 casting 块外面，status 变化后仍可见 */}
      {showResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a0a14]/95 animate-fade-in overflow-y-auto py-8">
          <div className="text-center">
            {/* 依次点亮六爻 */}
            <div className="flex flex-col items-center gap-2 mb-6">
              {Array.from({ length: 6 }, (_, i) => {
                const reversedIndex = 5 - i;
                const v = lines[reversedIndex];
                const isYang = v === 7 || v === 9;
                const isChanging = v === 6 || v === 9;
                return (
                  <div
                    key={i}
                    className="flex items-center gap-2"
                    style={{
                      opacity: 0,
                      animation: `fade-in 0.4s ease-out ${i * 0.15 + 0.3}s forwards`,
                    }}
                  >
                    <span className="text-xs text-[#807060] w-6 text-right">{LINE_NAMES[reversedIndex]}</span>
                    {isYang ? (
                      <div className={`w-20 h-1 rounded ${isChanging ? 'bg-gold' : 'bg-[#d4a843]'}`} />
                    ) : (
                      <div className="flex gap-1.5">
                        <div className={`w-8 h-1 rounded ${isChanging ? 'bg-gold' : 'bg-[#d4a843]'}`} />
                        <div className={`w-8 h-1 rounded ${isChanging ? 'bg-gold' : 'bg-[#d4a843]'}`} />
                      </div>
                    )}
                    {isChanging && (
                      <span className="text-xs text-gold">变</span>
                    )}
                  </div>
                );
              })}
            </div>
            <div
              className="text-4xl font-serif text-gold mb-3 animate-pulse-glow"
              style={{ opacity: 0, animation: 'fade-in 0.6s ease-out 1.2s forwards' }}
            >
              卦成
            </div>
            <div
              className="text-sm text-[#a09880] mb-6"
              style={{ opacity: 0, animation: 'fade-in 0.4s ease-out 1.5s forwards' }}
            >
              正在推演纳甲六亲...
            </div>
            <button
              onClick={() => router.push('/result')}
              className="btn-primary px-8 py-3 min-h-[44px]"
              style={{ opacity: 0, animation: 'fade-in 0.4s ease-out 1.2s forwards' }}
            >
              查看结果
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
