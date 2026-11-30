'use client';

import { useState } from 'react';

/**
 * 三枚铜钱掷出舞台
 *
 * 一次掷出由 tossId 驱动：元素按 tossId 重新挂载，CSS 动画自动重放；
 * 最后一枚铜钱 animationend 时标记落定并回调 onSettled，
 * 由调用方在那一刻提交这一爻（音效与爻位推进都在那里发生）。
 */

export type CoinFaces = [number, number, number]; // 3=字(阳面), 2=花(阴面)

interface CoinTossProps {
  faces: CoinFaces | null;
  /** 每次掷出递增，用于重启动画 */
  tossId: number;
  /** 是否正在摇动（决定抖动） */
  shaking: boolean;
  /** 0-1 充能进度，摇得越猛抖得越明显 */
  energy: number;
  /** 铜钱落定回调 */
  onSettled?: () => void;
}

export default function CoinToss({ faces, tossId, shaking, energy, onSettled }: CoinTossProps) {
  const [settledToss, setSettledToss] = useState(0);
  const settled = tossId > 0 && settledToss === tossId;

  const handleAnimationEnd = () => {
    if (tossId === 0 || settled) return;
    setSettledToss(tossId);
    onSettled?.();
  };

  return (
    <div className="relative w-full flex items-end justify-center h-[124px]" aria-hidden="true">
      {settled && <span key={`ripple-${tossId}`} className="coin-ripple" />}

      <div
        className={`flex items-end gap-4 ${shaking ? 'coin-shaking' : ''}`}
        style={{ transform: shaking ? `scale(${1 + energy * 0.05})` : undefined }}
      >
        {[0, 1, 2].map((index) => {
          const face = faces?.[index];
          const faceSettled = settled && typeof face === 'number';
          return (
            <div
              key={`${tossId}-${index}`}
              className={`coin ${tossId > 0 && !settled ? 'coin-flying' : ''} ${faceSettled ? 'coin-settled' : ''}`}
              style={
                {
                  '--dx': `${(index - 1) * 16}px`,
                  animationDelay: `${index * 70}ms`,
                } as React.CSSProperties
              }
              onAnimationEnd={index === 2 ? handleAnimationEnd : undefined}
            >
              <span>{faceSettled ? (face === 3 ? '字' : '花') : '?'}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
