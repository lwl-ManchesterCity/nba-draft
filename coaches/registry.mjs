/**
 * NBA AI 教练注册表（Coach Registry）
 *
 * 当前注册 0 号内置 NBA 基准教练（builtin）。
 * 后续新增自定义或不同风格/模型编写的 `coaches/<id>/coach.js` 只需在此注册即可接入。
 */

import { createBuiltinCoach } from './builtin/coach.js';

export function createCoachRegistry(context = {}) {
  const builtin = createBuiltinCoach(context);
  const coaches = new Map([[builtin.id, builtin]]);

  return {
    list() {
      return [...coaches.values()].map(({ id, name, tagline }) => ({ id, name, tagline }));
    },
    get(id = 'builtin') {
      return coaches.get(id) || builtin;
    },
  };
}
