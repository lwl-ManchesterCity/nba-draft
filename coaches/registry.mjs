/**
 * NBA AI 教练注册表（Coach Registry）
 *
 * 统一管理所有参赛 AI 教练插件。
 * 新增其他大模型（Gemini / Claude / DeepSeek / GLM 等）的 `coaches/<id>/coach.js` 后，
 * 只需在此导入并加入 `COACH_FACTORIES` 即可自动接入前端选择器与 `npm run arena` 天梯赛。
 */

import { createBuiltinCoach } from './builtin/coach.js';
import { createCoach as createGpt6Coach } from './gpt-6/coach.js';
import { createCoach as createGeminiNeonCoach } from './gemini-neon/coach.js';

const COACH_FACTORIES = [
  createBuiltinCoach,
  createGpt6Coach,
  createGeminiNeonCoach,
];

export function createCoachRegistry(context = {}) {
  const coaches = new Map();
  for (const factory of COACH_FACTORIES) {
    const coach = factory(context);
    if (coach && coach.id && typeof coach.decide === 'function') {
      coaches.set(coach.id, coach);
    }
  }
  const fallback = coaches.get('builtin') || [...coaches.values()][0];

  return {
    list() {
      return [...coaches.values()].map(({ id, name, tagline }) => ({ id, name, tagline }));
    },
    has(id) {
      return coaches.has(id);
    },
    get(id = 'builtin') {
      return coaches.get(id) || fallback;
    },
  };
}
