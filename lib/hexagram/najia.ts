import { HexagramData, NajiaLine } from '@/types/hexagram';
import { trigrams } from './trigrams';
import { dizhiToWuxing } from '@/lib/engine/wuxing';

/**
 * 纳甲计算
 *
 * 天干地支都取自上下卦本身（纳甲是「卦」的属性，与卦所属的宫无关），
 * 数组一律「从初爻到上爻」：
 *   初爻 = 下卦 najia_inner[0]
 *   二爻 = 下卦 najia_inner[1]
 *   三爻 = 下卦 najia_inner[2]
 *   四爻 = 上卦 najia_outer[0]
 *   五爻 = 上卦 najia_outer[1]
 *   上爻 = 上卦 najia_outer[2]
 */
export function calculateNajia(hexagram: HexagramData): NajiaLine[] {
  const upperTrigram = trigrams[hexagram.upperTrigram];
  const lowerTrigram = trigrams[hexagram.lowerTrigram];

  const makeLine = (tiangan: string, dizhi: string): NajiaLine => ({
    tiangan,
    dizhi,
    wuxing: dizhiToWuxing(dizhi),
  });

  return [
    makeLine(lowerTrigram.tiangan_inner, lowerTrigram.najia_inner[0]), // 初爻
    makeLine(lowerTrigram.tiangan_inner, lowerTrigram.najia_inner[1]), // 二爻
    makeLine(lowerTrigram.tiangan_inner, lowerTrigram.najia_inner[2]), // 三爻
    makeLine(upperTrigram.tiangan_outer, upperTrigram.najia_outer[0]), // 四爻
    makeLine(upperTrigram.tiangan_outer, upperTrigram.najia_outer[1]), // 五爻
    makeLine(upperTrigram.tiangan_outer, upperTrigram.najia_outer[2]), // 上爻
  ];
}
