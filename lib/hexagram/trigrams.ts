import { TrigramData, TrigramName } from '@/types/hexagram';

/**
 * 八卦纳甲表
 *
 * 依据《纳甲歌》：
 *   乾金甲子外壬午，坎水戊寅外戊申，艮土丙辰外丙戌，震木庚子外庚午，
 *   巽木辛丑外辛未，离火己卯外己酉，坤土乙未外癸丑，兑金丁巳外丁亥。
 *
 * 约定（全文统一，勿再变动）：
 *   - 所有地支数组一律「从初爻到上爻」排列，即 index 0 是该卦最下一爻。
 *   - 天干按卦固定：乾内甲外壬、坤内乙外癸，其余六卦内外同干。
 *     天干属于「卦」的属性，不属于「宫」——天风姤是乾上巽下，
 *     上卦取壬、下卦取辛，若按宫取干会算错。
 */
export const trigrams: Record<TrigramName, TrigramData> = {
  '乾': {
    name: '乾',
    lines: [1, 1, 1],
    wuxing: '金',
    direction: '西北',
    nature: '天',
    tiangan_outer: '壬',
    tiangan_inner: '甲',
    najia_outer: ['午', '申', '戌'],
    najia_inner: ['子', '寅', '辰'],
  },
  '坤': {
    name: '坤',
    lines: [0, 0, 0],
    wuxing: '土',
    direction: '西南',
    nature: '地',
    tiangan_outer: '癸',
    tiangan_inner: '乙',
    najia_outer: ['丑', '亥', '酉'],
    najia_inner: ['未', '巳', '卯'],
  },
  '震': {
    name: '震',
    lines: [1, 0, 0],
    wuxing: '木',
    direction: '东',
    nature: '雷',
    tiangan_outer: '庚',
    tiangan_inner: '庚',
    najia_outer: ['午', '申', '戌'],
    najia_inner: ['子', '寅', '辰'],
  },
  '巽': {
    name: '巽',
    lines: [0, 1, 1],
    wuxing: '木',
    direction: '东南',
    nature: '风',
    tiangan_outer: '辛',
    tiangan_inner: '辛',
    najia_outer: ['未', '巳', '卯'],
    najia_inner: ['丑', '亥', '酉'],
  },
  '坎': {
    name: '坎',
    lines: [0, 1, 0],
    wuxing: '水',
    direction: '北',
    nature: '水',
    tiangan_outer: '戊',
    tiangan_inner: '戊',
    najia_outer: ['申', '戌', '子'],
    najia_inner: ['寅', '辰', '午'],
  },
  '离': {
    name: '离',
    lines: [1, 0, 1],
    wuxing: '火',
    direction: '南',
    nature: '火',
    tiangan_outer: '己',
    tiangan_inner: '己',
    najia_outer: ['酉', '未', '巳'],
    najia_inner: ['卯', '丑', '亥'],
  },
  '艮': {
    name: '艮',
    lines: [0, 0, 1],
    wuxing: '土',
    direction: '东北',
    nature: '山',
    tiangan_outer: '丙',
    tiangan_inner: '丙',
    najia_outer: ['戌', '子', '寅'],
    najia_inner: ['辰', '午', '申'],
  },
  '兑': {
    name: '兑',
    lines: [1, 1, 0],
    wuxing: '金',
    direction: '西',
    nature: '泽',
    tiangan_outer: '丁',
    tiangan_inner: '丁',
    najia_outer: ['亥', '酉', '未'],
    najia_inner: ['巳', '卯', '丑'],
  },
};

export const trigramList: TrigramName[] = ['乾', '兑', '离', '震', '巽', '坎', '艮', '坤'];

export function getTrigramByName(name: TrigramName): TrigramData {
  return trigrams[name];
}
