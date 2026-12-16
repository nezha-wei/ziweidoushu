/**
 * 掌象规则引擎：把三项视觉特征按固定规则映射为三爻单卦。
 * 视觉特征是观测指标，卦象是文化象征映射，不是科学预测。
 */
import type { PalmClarity, PalmDensity, PalmFeatures, PalmShape } from '../vision/palmFeatures';

export interface TrigramSpec {
  name: string;
  symbol: string;
  epithet: string;
  keywords: [string, string, string];
  summary: string;
}

export interface PalmReading {
  id: string;
  name: string;
  trigram: string;
  symbol: string;
  keywords: [string, string, string];
  summary: string;
  lines: [0 | 1, 0 | 1, 0 | 1];
  basis: string;
  ruleVersion: string;
  disclaimer: string;
}

export const PALM_RULE_VERSION = 'palm-v1';
export const PALM_DISCLAIMER = '掌象是计算机视觉特征到八卦原型的文化象征映射，仅供课程演示与文化娱乐，不是科学预测。';

const TRIGRAMS: Record<number, TrigramSpec> = {
  0: {
    name: '坤象 · 厚载', symbol: '☷', epithet: '地',
    keywords: ['包容', '稳重', '善协作'],
    summary: '你习惯先看清整体，再一步一步把事做实。比起抢在前面，你更擅长接住细节、照顾节奏，也容易成为让人放心的伙伴。',
  },
  1: {
    name: '震象 · 启程', symbol: '☳', epithet: '雷',
    keywords: ['行动力', '敢于尝试', '带来变化'],
    summary: '想到就愿意先迈一步，你常在不经意间把气氛带动起来。新的环境对你不是阻碍，更像是可以敲开的一扇门。',
  },
  2: {
    name: '坎象 · 深流', symbol: '☵', epithet: '水',
    keywords: ['敏锐', '谨慎', '能应变'],
    summary: '你不太急着下结论，习惯多看一层、多想一步。遇到变化时，你往往能找到绕过去的办法，安静却有韧性。',
  },
  3: {
    name: '兑象 · 悦语', symbol: '☱', epithet: '泽',
    keywords: ['亲和', '善表达', '有感染力'],
    summary: '你容易感受到别人的情绪，也愿意用轻松的话语拉近距离。把想法说出来、把气氛变好，是你自然拥有的能力。',
  },
  4: {
    name: '艮象 · 止定', symbol: '☶', epithet: '山',
    keywords: ['专注', '有边界', '沉得住气'],
    summary: '你知道什么时候该停下来，把一件事做深做透。外界再热闹，你也更愿意守住自己的节奏，先把眼前这块石头垒稳。',
  },
  5: {
    name: '离象 · 明辨', symbol: '☲', epithet: '火',
    keywords: ['热情', '有审美', '看得清楚'],
    summary: '你对明亮、清晰和美感很敏感，也愿意认真表达自己的喜欢。热情之外，你常能看到别人忽略的关键处。',
  },
  6: {
    name: '巽象 · 入微', symbol: '☴', epithet: '风',
    keywords: ['灵活', '善沟通', '会借力'],
    summary: '你像风一样懂得绕行与渗透，不爱硬碰硬，却能把事情慢慢推进。善于观察和借力，让你在复杂关系里保持从容。',
  },
  7: {
    name: '乾象 · 行健', symbol: '☰', epithet: '天',
    keywords: ['主动', '有主见', '敢担当'],
    summary: '你习惯主动定方向，也愿意为选择承担结果。只要目标清楚，你能把热度变成持续推进的力量，带着身边的人往前走。',
  },
};

const SHAPE_LABEL: Record<PalmShape, string> = {
  broad: '掌形偏方阔（阳）',
  slender: '掌形偏修长（阴）',
};
const CLARITY_LABEL: Record<PalmClarity, string> = {
  clear: '纹路偏清晰（阳）',
  soft: '纹路偏细浅（阴）',
};
const DENSITY_LABEL: Record<PalmDensity, string> = {
  dense: '纹路偏繁密（阳）',
  sparse: '纹路偏疏朗（阴）',
};

export function featureLineLabels(features: PalmFeatures): [string, string, string] {
  return [SHAPE_LABEL[features.shape], CLARITY_LABEL[features.clarity], DENSITY_LABEL[features.density]];
}

export function palmReading(features: PalmFeatures): PalmReading {
  const bottom: 0 | 1 = features.shape === 'broad' ? 1 : 0;
  const middle: 0 | 1 = features.clarity === 'clear' ? 1 : 0;
  const top: 0 | 1 = features.density === 'dense' ? 1 : 0;
  const code = bottom | (middle << 1) | (top << 2);
  const spec = TRIGRAMS[code];
  const lines = featureLineLabels(features);
  return {
    id: `trigram-${code}`,
    name: spec.name,
    trigram: spec.name[0],
    symbol: spec.symbol,
    keywords: [...spec.keywords] as [string, string, string],
    summary: spec.summary,
    lines: [bottom, middle, top],
    basis: `${lines.join(' + ')} → ${spec.name} ${spec.symbol}`,
    ruleVersion: PALM_RULE_VERSION,
    disclaimer: PALM_DISCLAIMER,
  };
}
