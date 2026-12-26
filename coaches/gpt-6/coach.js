/**
 * GPT-6 战术教练 | 先看五人能打什么，再看哪一块拼图最难替代。
 * Pick：按位置筛选可行终阵，估计对位、七维上限与深度、球权和双向攻防收益。
 * 用拿走一人后最佳终阵的降幅衡量稀缺性，沿真实手序搜索，连选按同一方行动。
 * Ban：首轮蓝方保留第一选择，红方比较拆核与留双星；次轮比较双方补齐两人的
 * 方案，优先破坏对手且难以替代的组合，扣除自己失去该球员的机会成本。
 * 排阵：用五位掩码枚举主副位；错位时依次比较最大距离、极端错位人数、
 * 总代价、主位命中和位置专项，分数相同按固定顺序决胜。全程只写局部数据。
 */

const POS = ['PG', 'SG', 'SF', 'PF', 'C'];
const ROLES = ['控卫', '分卫', '小前锋', '大前锋', '中锋'];
// 小写为禁，大写为选。
const SNAKE = 'BRRBBRRBBR';
const BP = 'brbrBRRBBRbrrbbrBRRB';
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const ramp = (x, start, width) => clamp((x - start) / width, 0, 1);
const num = (x, fallback) => (Number.isFinite(x) ? x : fallback);
const indexOfBit = (bit) => 31 - Math.clz32(bit);
const COST = [0, 2, 7.5, 15, 20];

function card(p, id, mixed) {
  const profile = p?.profile ?? {};
  const r = profile.ratings ?? p?.ratings2k ?? {};
  const ovr = num(profile.ovr, num(p?.ovr, 70));
  const first = POS.indexOf(profile.pos5 ?? p?.ratings2k?.pos1);
  const main = first >= 0 ? first : p?.position === 'C' ? 4 : p?.position === 'G' ? 1 : 2;
  const alt = POS.indexOf(profile.pos2 ?? p?.ratings2k?.pos2);
  const slots = (1 << main) | (alt < 0 ? 0 : 1 << alt);
  const h = num(p?.heightCm, 200);
  const load = num(p?.per36?.load, clamp(3.91 + 0.7722 * num(p?.pts, 12) + 0.1468 * num(p?.ast, 2.5), 14, 36));
  const cutoff = num(profile.highLoadCutoff, mixed ? 27.5 : 24.5);
  const usage = ramp(load, cutoff - 2.5, 8);
  const c = num(r.creation, 60),
    s = num(r.outside, 60),
    a = num(r.playmaking, 56);
  const e = num(r.efficiency, 60),
    i = num(r.interiorDef, 58);
  const d = num(r.perimeterDef, 60),
    b = num(r.rebounding, 58);
  const skill = [c, s, a, e, i, d, b];
  const shot = ramp(s, 68, 24);
  const rim = ramp(i, 64, 26) * (slots & 24 ? 1 : 0.3);
  const glass = ramp(b, 64, 28);
  const clog = main === 4 && !profile.traits?.isShooter ? ramp(74 - s, 0, 28) : 0;
  const role = [
    0.23 * a + 0.16 * c + 0.12 * s + 0.09 * d,
    0.2 * c + 0.18 * s + 0.12 * e + 0.1 * d,
    0.15 * c + 0.14 * s + 0.16 * d + 0.15 * b,
    0.18 * b + 0.17 * i + 0.13 * e + 0.12 * s,
    0.22 * i + 0.2 * b + 0.12 * e + 0.06 * a,
  ].map((v) => v + 0.4 * ovr);
  const fit = [
    0.12 * (a + 205 - h),
    0.09 * s + 0.06 * d + 0.05 * (205 - h),
    0.08 * d + 0.04 * s - 0.15 * Math.abs(h - 202),
    0.07 * b + 0.04 * i + 0.12 * (h - 198),
    0.1 * i + 0.08 * b + 0.18 * (h - 204),
  ];
  const dist = POS.map((_, k) => Math.min(Math.abs(main - k), alt < 0 ? 5 : Math.abs(alt - k)));
  // 只用于缩小搜索池。终阵中高负荷代价由五人共同承担。
  const base =
    0.115 * (c + s + a + e + i + d + b) +
    0.07 * (i + d + b) +
    1.4 * shot +
    1.6 * rim -
    (mixed ? 5 : 4) * usage -
    0.16 * load;
  const rank = role.map((v, k) => v + base - 2.6 * COST[dist[k]]);
  return {
    id,
    name: p?.name ?? String(id),
    main,
    slots,
    h,
    load,
    usage,
    skill,
    shot,
    rim,
    glass,
    clog,
    role,
    fit,
    dist,
    rank,
    bit: 0,
  };
}

// 枚举固定球员的可行落位。每个空位集合仅保留错位最少的安排。
function openings(team) {
  const costs = new Map();
  function visit(j, free, worst, extremes, cost) {
    if (j === team.length) {
      const key = worst * 1000 + extremes * 100 + cost;
      if (key < (costs.get(free) ?? Infinity)) costs.set(free, key);
      return;
    }
    for (let bits = free; bits; bits &= bits - 1) {
      const bit = bits & -bits,
        gap = team[j].dist[indexOfBit(bit)];
      visit(j + 1, free ^ bit, Math.max(worst, gap), extremes + (gap >= 3), cost + COST[gap]);
    }
  }
  visit(0, 31, 0, 0, 0);
  const min = Math.min(...costs.values());
  return [...costs.keys()].filter((mask) => costs.get(mask) === min);
}

// 先尝试全员本位。正常首发每人至多两个分支，只有无法落位时才放宽距离。
function alignment(five) {
  let best = Infinity,
    talent = 0,
    penalty = 0;
  function visit(j, free, limit, extremes, cost, hits, fit, sum) {
    if (j === 5) {
      const key = extremes * 1e6 + cost * 10000 - hits * 200 - fit;
      if (key < best) {
        best = key;
        talent = sum;
        penalty = cost;
      }
      return;
    }
    const p = five[j];
    for (let bits = limit ? free : free & p.slots; bits; bits &= bits - 1) {
      const bit = bits & -bits,
        k = indexOfBit(bit),
        gap = p.dist[k];
      if (gap <= limit)
        visit(
          j + 1,
          free ^ bit,
          limit,
          extremes + (gap >= 3),
          cost + COST[gap],
          hits + (k === p.main),
          fit + p.fit[k],
          sum + p.role[k],
        );
    }
  }
  for (let limit = 0; limit <= 4 && best === Infinity; limit++) visit(0, 31, limit, 0, 0, 0, 0, 0);
  return 0.06 * talent - 0.081 * penalty;
}

// 每项能力在五人均值与前两名之间插值。组织另记第一、第二发起点。
const SPECIALIST = [0.45, 0.25, 0.48, 0.25, 0.55, 0.3, 0.4];
function evaluate(five, mask, mixed) {
  const dims = [];
  let total = 0,
    lead = 0,
    backup = 0;
  for (let k = 0; k < 7; k++) {
    let sum = 0,
      high = 0,
      next = 0;
    for (let j = 0; j < 5; j++) {
      const x = five[j].skill[k];
      sum += x;
      if (x >= high) {
        next = high;
        high = x;
      } else if (x > next) next = x;
    }
    if (k === 2) {
      lead = high;
      backup = next;
    }
    const avg = sum / 5;
    const level = avg + SPECIALIST[k] * ((high + next) / 2 - avg);
    dims.push(level);
    total += level;
  }
  let load = 0,
    usage = 0,
    space = 0,
    rim = 0,
    boards = 0,
    crowd = 0,
    height = 0,
    depth = 0;
  for (const p of five) {
    load += p.load;
    usage += p.usage;
    space += p.shot;
    rim += p.rim;
    boards += p.glass;
    crowd += p.clog;
    height += p.h;
    depth += ramp(p.skill[2], 68, 24);
  }
  const excess = Math.max(0, Math.round(load) - (mixed ? 124 : 114));
  const tax = Math.min(
    1.5,
    (0.47 * Math.max(0, usage - 1.75) + 0.023 * excess) * (1 - 0.037 * Math.min(4, space)),
  );
  const chemistry =
    0.95 * ramp(lead, 68, 24) +
    0.32 * ramp(backup, 65, 23) +
    (0.26 * depth) / (depth + 1.5) +
    (1.74 * space) / (1.35 + space) +
    (1.21 * rim) / (0.55 + rim) +
    boards / (0.9 + boards) -
    tax -
    0.7 * Math.max(0, crowd - 1.05) -
    0.09 * Math.max(0, 194 - height / 5);
  const value = alignment(five) + 0.0386 * total + chemistry;
  const [create, shoot, pass, finish, inside, outside, reb] = dims;
  return {
    mask,
    value,
    score: value,
    reb,
    drive: 1.56 * ramp((create + finish) / 2, 66, 29),
    paint: ramp(84 - inside, 0, 32),
    spread: 1.35 * ramp(shoot, 68, 27),
    arc: ramp(84 - outside, 0, 30),
    passing: 0.92 * ramp(pass, 68, 27),
    help: ramp(83 - (inside + outside) / 2, 0, 28),
    pressure: 0.92 * ramp(outside, 70, 22),
    handle: ramp(82 - lead, 0, 22),
    glass: 0.76 * ramp(reb, 68, 24),
  };
}

function attack(a, b) {
  return (
    a.drive * b.paint +
    a.spread * b.arc +
    a.passing * b.help +
    a.pressure * b.handle +
    a.glass * ramp(a.reb - b.reb, 2, 18)
  );
}

function margin(a, b) {
  return a.value - b.value + attack(a, b) - attack(b, a);
}

// 一人一位二进制标记。按双方所有可行空位轮流分配名额，避免总评挤掉稀缺位置。
function makeBoard(players, holes, late) {
  const queues = POS.map((_, k) => {
    if (!(holes & (1 << k))) return [];
    return players.filter((p) => p.dist[k] <= (late ? 1 : 0)).sort((a, b) => b.rank[k] - a.rank[k] || a.id - b.id);
  });
  const board = [];
  const width = Math.max(...queues.map((q) => q.length));
  for (let j = 0; j < width && board.length < 30; j++) {
    for (const queue of queues) {
      const p = queue[j];
      if (!p || p.bit) continue;
      p.bit = 1 << board.length;
      board.push(p);
      if (board.length === 30) break;
    }
  }
  return { board, queues };
}

// 终阵表只记录尚需选入的人。后续每个分支只做掩码过滤，无须反复计算阵容。
function plans(team, open, market, mixed) {
  const { board, queues } = market;
  const list = [],
    five = team.slice();
  if (team.length >= 3) {
    if (team.length === 5) return [evaluate(five, 0, mixed)];
    for (let j = 0; j < board.length; j++) {
      const p = board[j];
      five[team.length] = p;
      if (team.length === 4) list.push(evaluate(five, p.bit, mixed));
      else
        for (let k = j + 1; k < board.length; k++) {
          five[4] = board[k];
          list.push(evaluate(five, p.bit | board[k].bit, mixed));
        }
    }
    return list;
  }
  const seen = new Set();
  const width = [6, 7, 9][team.length];
  const bySlot = queues.map((q) => q.filter((p) => p.bit).slice(0, width));
  function fill(free, mask, j) {
    if (!free) {
      if (!seen.has(mask)) {
        seen.add(mask);
        list.push(evaluate(five, mask, mixed));
      }
      return;
    }
    const bit = free & -free;
    for (const p of bySlot[indexOfBit(bit)]) {
      if (mask & p.bit) continue;
      five[j] = p;
      fill(free ^ bit, mask | p.bit, j + 1);
    }
  }
  for (const free of open) fill(free, 0, team.length);
  return list;
}

function strongest(list) {
  return list.reduce((a, b) => (a.value > b.value ? a : b));
}

function order(list, rival) {
  for (const x of list) x.score = margin(x, rival) + rival.value;
  list.sort((a, b) => b.score - a.score || a.mask - b.mask);
}

function first(list, used, mine) {
  for (let j = 0; j < list.length; j++) {
    if ((list[j].mask & used) === mine) return list[j];
  }
  return null;
}

// 对最好的若干条路径做反事实移除。统计最佳替代损失、方案覆盖率和选入损失。
// 被选走的球员必须出现在己方终阵中，被禁及被对方选走的球员不得出现。
function demand(list, used, mine, best, scratch) {
  const core = best.mask & ~used;
  let pending = core,
    options = 0,
    count = 0,
    gap = 0;
  const { loss, share, regret } = scratch;
  loss.fill(0);
  share.fill(0);
  regret.fill(2);
  for (let j = 0; j < list.length; j++) {
    const x = list[j];
    if ((x.mask & used) !== mine) continue;
    gap = best.score - x.score;
    for (let bits = pending & ~x.mask; bits; bits &= bits - 1) {
      loss[indexOfBit(bits & -bits)] = gap;
    }
    pending &= x.mask;
    if (count < 16) {
      const weight = 1 / ((1 + 5 * gap) * (1 + count * 0.12));
      for (let bits = x.mask & ~used; bits; bits &= bits - 1) {
        const k = indexOfBit(bits & -bits);
        share[k] += weight;
        if (regret[k] > gap) regret[k] = gap;
      }
      options |= x.mask & ~used;
    }
    if (++count >= 64 || (count >= 16 && !pending)) break;
  }
  for (let bits = pending; bits; bits &= bits - 1) {
    loss[indexOfBit(bits & -bits)] = gap + 0.12;
  }
  scratch.options = options;
  return scratch;
}

function choices(mine, theirs, ban, opening, blue) {
  const result = [];
  const source = ban ? theirs : mine;
  let protect = -1,
    premium = -1;
  for (let bits = source.options; bits; bits &= bits - 1) {
    const bit = bits & -bits,
      k = indexOfBit(bit);
    const need = mine.loss[k] + 0.035 * mine.share[k];
    const threat = theirs.loss[k] + 0.035 * theirs.share[k];
    if (need > premium) {
      premium = need;
      protect = bit;
    }
    let priority;
    if (opening) priority = threat;
    else if (ban) priority = threat - (blue ? 0.9 : 0.48) * need - 0.32 * theirs.regret[k];
    else priority = need + 0.75 * threat - 0.75 * mine.regret[k];
    result.push({ bit, priority });
  }
  if (opening && blue && result.length > 1) {
    for (const item of result) if (item.bit === protect) item.priority -= 100;
  }
  return result.sort((a, b) => b.priority - a.priority || a.bit - b.bit);
}

// 尚有多轮禁选时，用连续失去关键补位后的阵容强度衡量抗封锁能力。
function reserve(list, used, mine, best, count) {
  if (!count || !(best.mask & ~used)) return 0;
  let current = best;
  for (let j = 0; j < count; j++) {
    let weakest = current,
      deny = 0;
    for (let bits = current.mask & ~used; bits; bits &= bits - 1) {
      const bit = bits & -bits;
      const next = first(list, used | bit, mine);
      if (!next) return best.score - current.score + 0.65;
      if (next.score <= weakest.score) {
        weakest = next;
        deny = bit;
      }
    }
    used |= deny;
    current = weakest;
  }
  return best.score - current.score;
}

function buffers() {
  return { loss: new Float64Array(30), share: new Float64Array(30), regret: new Float64Array(30), options: 0 };
}

// 截断时双方的最优设想可能包含同一人。估算先行动方拿走其中一张的收益。
function initiative(list, used, mine, best, shared) {
  let gain = 0;
  for (let bits = shared; bits; bits &= bits - 1) {
    const next = first(list, used | (bits & -bits), mine);
    if (next) gain = Math.max(gain, best.score - next.score);
  }
  return 0.52 * gain;
}

function search(us, them, sequence, turn, blue) {
  const bp = sequence === BP;
  const opening = bp && turn < 4;
  // 搜索深度按手序固定，不依赖机器速度。优先保留完整连选窗口。
  const early = bp ? [7, 7, 7, 7, 7, 9, 9, 10, 10, 13] : [3, 5, 5, 7, 7];
  const horizon = early[turn] ?? sequence.length;
  const cache = new Map();
  const workA = buffers(),
    workB = buffers();
  const futureBans = bp ? sequence.slice(horizon, 16) : '';
  const redBans = futureBans.split('r').length - 1,
    blueBans = futureBans.split('b').length - 1;
  let partner = 0;
  function solve(t, used, own, opp, alpha, beta) {
    // 禁人次序不同，但无人入队且可用集相同时，后续博弈完全相同。
    const bansOnly = !own && !opp;
    if (bansOnly && cache.has(used)) return cache.get(used);
    const a = first(us, used, own),
      b = first(them, used, opp);
    if (!a || !b) return null;
    if (t >= horizon) {
      let edge = margin(a, b);
      if (bp && t >= 9 && t < 16) {
        const riskA = reserve(us, used, own, a, blue ? redBans : blueBans);
        const riskB = reserve(them, used, opp, b, blue ? blueBans : redBans);
        edge += 0.74 * (riskB - riskA);
      } else if (t < sequence.length) {
        const shared = a.mask & b.mask & ~used;
        edge +=
          (sequence[t] === 'B') === blue
            ? initiative(them, used, opp, b, shared)
            : -initiative(us, used, own, a, shared);
      }
      return edge;
    }
    const action = sequence[t],
      isBlue = action.toUpperCase() === 'B';
    const max = isBlue === blue,
      ban = action === action.toLowerCase();
    const left = demand(us, used, own, a, workA);
    const right = us === them && bansOnly ? left : demand(them, used, opp, b, workB);
    const moves = choices(max ? left : right, max ? right : left, ban, bp && t < 4, isBlue);
    if (!moves.length) return margin(a, b);
    const width = opening
      ? t < 4
        ? 3
        : 2
      : bp && t >= 10 && t < 16
        ? t - turn <= 2
          ? 3
          : 2
        : t - turn > 3
          ? 2
          : 4;
    const lower = alpha,
      upper = beta;
    let score = max ? -Infinity : Infinity;
    for (let j = 0; j < Math.min(width, moves.length); j++) {
      const bit = moves[j].bit;
      const value = solve(
        t + 1,
        used | bit,
        own | (max && !ban ? bit : 0),
        opp | (!max && !ban ? bit : 0),
        alpha,
        beta,
      );
      // 某位置的候选被截断耗尽时，不把搜索池为空当成实际胜负。
      if (value === null) continue;
      if (max && t === turn + 1 && !ban && value > score) partner = bit;
      if (max) {
        score = Math.max(score, value);
        alpha = Math.max(alpha, score);
      } else {
        score = Math.min(score, value);
        beta = Math.min(beta, score);
      }
      if (alpha >= beta) break;
    }
    if (!Number.isFinite(score)) return margin(a, b);
    if (bansOnly && score > lower && score < upper) cache.set(used, score);
    return score;
  }
  const ban = sequence[turn] === sequence[turn].toLowerCase();
  const left = demand(us, 0, 0, us[0], buffers()),
    right = demand(them, 0, 0, them[0], buffers());
  const moves = choices(left, right, ban, opening, blue).slice(0, 8);
  const scored = [];
  for (const { bit, priority } of moves) {
    if (priority < -90) continue;
    partner = 0;
    const value = solve(turn + 1, bit, ban ? 0 : bit, 0, -Infinity, Infinity);
    const k = indexOfBit(bit);
    if (value === null) continue;
    // 短搜索优先争夺稀缺角色，完整推演则直接比较终局。
    const bonus = horizon === sequence.length ? 0 : (opening && !blue ? 0.24 : 0.09) * priority;
    scored.push({ k, score: value + bonus, denial: right.loss[k], partner });
  }
  return scored.sort((a, b) => b.score - a.score || b.denial - a.denial || a.k - b.k);
}

function describe(p, team) {
  const [c, s, a, e, i, d, b] = p.skill;
  const peak = (k) => Math.max(0, ...team.map((x) => x.skill[k]));
  if (a >= 89 && a > peak(2)) return '主控串联与持球发起';
  if (i >= 86 && i > peak(4)) return s >= 80 ? '护框和外拆投射' : '篮下协防与护框';
  if (b >= 83 && b > peak(6)) return '篮板控制与二次进攻';
  if (s >= 87) return '远投牵制与无球接应';
  if (d >= 84) return s >= 79 ? '外线领防和远投能力' : '外线领防与换防';
  if (i >= 82 && p.rim >= 0.6) return '篮下协防与禁区保护';
  if (p.usage < 0.35 && team.some((x) => x.usage > 0.6)) return '低球权消耗的接应能力';
  if (c >= 84 && e >= 85) return '持球攻坚与高效终结';
  if (p.slots & (p.slots - 1)) return '双位置轮转的灵活性';
  return ROLES[p.main] + '位置的阵容深度';
}

function explain(p, own, opp, ban, opening, blue, pair, denial) {
  const target = ban ? opp : own;
  const asset = describe(p, target);
  const [create, shoot, pass, finish, inside, defend, reb] = p.skill;
  const peak = (team, k) => Math.max(0, ...team.map((x) => x.skill[k]));
  if (ban && !opening) {
    if (pass >= 88 && peak(opp, 2) < 85)
      return `对手还缺主控，禁掉组织能力达${pass}的发起点，迫使他们另找持球人。`;
    if (inside >= 85 && peak(opp, 4) < 82) return `对手禁区缺少保护，封锁内防${inside}的护框手，保留突破空间。`;
    if (shoot >= 85 && opp.filter((x) => x.skill[1] >= 80).length < 2)
      return `对手外线火力不足，禁掉投射${shoot}的射手，限制他们拉开空间。`;
    if (reb >= 85 && peak(opp, 6) < 80) return `对手还缺篮板支柱，禁掉篮板能力达${reb}的球员，争取二次进攻优势。`;
  }
  if (opening)
    return blue
      ? '保留首抢目标，禁掉这名' + ROLES[p.main] + '，削弱对手连选时的' + asset + '。'
      : '禁掉这名' + ROLES[p.main] + '，防止对方先手拿到他的' + asset + '。';
  if (ban) return '禁掉这名' + ROLES[p.main] + '，让对手更难在最后两席补强' + asset + '。';
  if (pair) return '连选先锁定' + asset + '，下一手计划搭配一名' + ROLES[pair.main] + '。';
  if (opp.length >= 3) {
    if (inside >= 86 && peak(own, 4) < 84) return `内防${inside}，让他坐镇禁区，外线防守人就能更放心地施压。`;
    if (pass >= 89 && peak(own, 2) < 85) return `组织能力达${pass}，让他主导挡拆，减轻其他得分手的持球负担。`;
    if (defend >= 84 && peak(opp, 2) < 83) return `对手缺少强力主控，用他${defend}的外防能力压迫第一传。`;
    if (shoot >= 86 && peak(opp, 5) < 83) return `对方外线领防偏弱，利用他${shoot}的投射能力拉开空间，惩罚收缩。`;
    if (create >= 85 && finish >= 85 && peak(opp, 4) < 81)
      return '对方禁区还缺护框支柱，选他持球突破，直接攻打篮下。';
    if (reb >= 84 && peak(opp, 6) < 80) return `对手篮板保护偏弱，利用他${reb}的篮板能力争抢二次进攻机会。`;
  }
  if (own.length === 4) return '最后一席选入这名' + ROLES[p.main] + '，为首发补上' + asset + '。';
  if (denial > 0.15) return '抢下这名' + ROLES[p.main] + '，增强' + asset + '，同时截断对手的优先补强。';
  return (
    '选入这名' +
    ROLES[p.main] +
    '，利用他的' +
    asset +
    '，' +
    (own.length ? '完善现有首发搭配。' : '确立首发建队方向。')
  );
}

export function createCoach(context) {
  return {
    id: 'gpt-6',
    name: 'GPT-6 战术教练',
    tagline: '终阵推演 · 连选布局 · 定向封锁',
    decide(draftState) {
      const { pool, home = [], away = [], available = [], side, mode, turn = 0, kind } = draftState;
      // 空集合没有合法 ID，沿用基准教练的无行动约定。
      if (!available.length) return null;
      const mixed = mode === 'mixed' || !!pool?.isMixed;
      const map = pool?.playerMap ?? new Map((pool?.players ?? []).map((p) => [p.id, p]));
      const read = (id) => card(map.get(id), id, mixed);
      const blue = side === 'blue',
        ban = kind === 'ban';
      const own = (blue ? home : away).slice(0, 5).map(read);
      const opp = (blue ? away : home).slice(0, 5).map(read);
      const players = [...new Set(available)].map(read);
      const sequence = ban || turn > home.length + away.length ? BP : SNAKE;
      const opening = ban && turn < 4;
      const ownOpen = openings(own),
        oppOpen = openings(opp);
      const holes = [...ownOpen, ...oppOpen].reduce((a, b) => a | b, 0);
      const market = makeBoard(players, holes, Math.min(own.length, opp.length) >= 3);
      const { board } = market;
      let ranked = [];
      const expected = sequence[turn];
      if (!ban && own.length === 4 && opp.length === 5) {
        // 最后一手不截断候选池，逐个检查所有合法球员的实际落位和相克。
        const rival = evaluate(opp, 0, mixed);
        ranked = players
          .map((p) => ({ p, score: margin(evaluate([...own, p], 0, mixed), rival) }))
          .sort((a, b) => b.score - a.score || a.p.id - b.p.id);
      } else if (
        board.length &&
        players.length >= 10 - own.length - opp.length &&
        expected === (blue ? (ban ? 'b' : 'B') : ban ? 'r' : 'R')
      ) {
        const us = plans(own, ownOpen, market, mixed);
        const them = !own.length && !opp.length ? us : plans(opp, oppOpen, market, mixed);
        if (us.length && them.length) {
          const rival = strongest(them),
            target = strongest(us);
          order(us, rival);
          if (them !== us) order(them, target);
          ranked = search(us, them, sequence, turn, blue).map((x) => ({ ...x, p: board[x.k] }));
        }
      }
      // 残池不足以推演整局时，按仍能落位的位置和即战力比较。也用来补足观战名单。
      if (ranked.length < Math.min(5, players.length)) {
        const used = new Set(ranked.map((x) => x.p.id));
        const open = (ban ? oppOpen : ownOpen).reduce((a, b) => a | b, 0) || 31;
        const backup = players
          .filter((p) => !used.has(p.id))
          .map((p) => {
            const fit = Math.max(...p.rank.map((v, k) => (open & (1 << k) ? v : -Infinity)));
            return { p, fit };
          })
          .sort((a, b) => b.fit - a.fit || a.p.id - b.p.id);
        const floor = (ranked[ranked.length - 1]?.score ?? 0) - 0.1;
        for (const x of backup.slice(0, 5 - ranked.length)) {
          ranked.push({ p: x.p, score: floor + (x.fit - backup[0].fit) / 10 });
        }
      }
      const top = ranked[0],
        p = top.p;
      const double = !ban && expected && sequence[turn + 1] === expected;
      const pair = double && top.partner ? board[indexOfBit(top.partner)] : null;
      const control = [...own, ...(ban ? [] : [p])];
      const spaced = control.filter((x) => x.skill[1] >= 80).length >= 3;
      return {
        playerId: p.id,
        playerName: p.name,
        reason:
          players.length === 1
            ? ban
              ? '只剩这一名合法候选，按本轮禁人顺序将他移出球员池。'
              : '只剩这一名合法候选，选入后按主副位置安排首发。'
            : explain(p, own, opp, ban, opening, blue, pair, top.denial),
        style: spaced
          ? { key: 'spread', label: '多点拉开', summary: '用射手牵制协防，为持球核心创造攻框路线。' }
          : { key: 'balance', label: '攻防均衡', summary: '围绕主控与护框核心分配球权，优先保留难以替代的拼图。' },
        // 观战分为本手相对值，首位固定为 100，并非比赛胜率。
        shortlist: ranked.slice(0, 5).map((x) => ({
          playerId: x.p.id,
          name: x.p.name,
          score: Math.max(0, Math.round(10000 + 1000 * (x.score - top.score)) / 100),
          reason: describe(x.p, ban ? opp : own),
        })),
      };
    },
  };
}
