# COURTSIDE / DRAFT（NBA 选秀模拟器）· AI 教练算法开发规范（COACH_SPEC）

> 本规范可直接作为 Prompt 发给任意大模型（Gemini / GPT / Claude / DeepSeek / GLM / Qwen 等），让其独立编写一份纯 JS 的 NBA BP 教练模块 `coaches/<model>/coach.js`。
> 所有参赛教练将在 **同一套已封板的权威裁判引擎（v4.2）** 与 **统一自动排阵规则** 下进行现役池 / 混合池、普通蛇形 / 20 手 BP 的双边循环天梯赛与玩家对战评测。

---

## 1. 任务目标

请你扮演一名 **NBA 顶级总经理（GM）+ 战术主教练 + 博弈算法工程师**，编写一个 **100% 独立、零外部依赖的纯 JavaScript（ES Module）** BP（Ban / Pick）决策模块：

- 输出单个文件：`coach.js`
- 必须导出工厂函数：`export function createCoach(context)`
- **绝对通用与沙箱合规要求**：
  - **禁止**任何 `import`（零项目内部依赖、零 npm 包、零 `node:fs` / `node:path`、零网络请求 `fetch`）——整份策略必须是完全自包含的单文件纯 JS！
  - **禁止**修改传入的 `draftState`、`pool` 或任何球员对象（所有对象均已 `Object.freeze` 深度冻结，修改会直接抛出 `TypeError`）
  - **禁止**使用 `Math.random()`；如需平局打散请使用基于 `turn / home / away / seed` 的确定性哈希，保证同局可复现
  - `decide(draftState)` 必须为 **纯同步函数**（不要 `async`），单步决策耗时严格控制在 **120ms 以内**（推荐 < 30ms）
  - 严禁试图调用裁判源码作弊，请基于真实篮球建队逻辑、NBA 2K26 能力画像与 BP 博弈论独立设计你的评估、前瞻搜索与反制算法

---

## 2. 模块导出与返回协议

```js
export function createCoach(context) {
  return {
    id: 'your-model-id',           // 必填：唯一小写英文 ID，如 'gpt-6' / 'gemini-neon' / 'claude-opus'
    name: '你的教练名称',            // 必填：界面展示名，如 'GPT-6 战术教练'
    tagline: '一句话特色标签',       // 必填：≤ 20 字，如 '空间优先 · 位置稀缺卡池 · 相克反制'

    /**
     * 每一手 Ban 或 Pick 时调用（纯同步返回）
     * @param {DraftState} draftState
     * @returns {CoachDecision}
     */
    decide(draftState) {
      return {
        playerId,     // 必填：number，必须严格存在于 draftState.available 中！
        playerName,   // 必填：string，球员英文名（player.name）
        reason,       // 必填：string，简短中文决策理由（15–55 字），说明为什么这一手选/禁他
        style: {      // 可选：本局建队思路标签
          key: 'five-out',
          label: '五外空间',
          summary: '简短描述本局建队方向',
        },
        shortlist: [  // 可选：你评估的前 3–5 名候选，便于观战与复盘透视
          {
            playerId: 3112335,
            name: 'Nikola Jokic',
            score: 96.4,
            reason: '顶级组织中锋，兼顾空间与终结效率',
          },
        ],
      };
    },
  };
}
```

---

## 3. 传入参数说明（`draftState`）

每一手轮到你操作时，系统会传入不可变的 `draftState`：

```ts
interface DraftState {
  mode: 'current' | 'mixed'        // 'current' = 现役池（402人，388 NBA 2K26 + 14 2026新秀校准）
                                   // 'mixed'   = 混合巅峰池（142人，100% NBA 2K26 历史×现役巅峰卡）
  kind: 'ban' | 'pick'             // 当前是禁用（ban）还是选人（pick）
  side: 'blue' | 'red'             // 'blue' = 主队（先手），'red' = 客队（后手）
  home: readonly number[]          // 主队当前已选球员 ID（0–5 人）
  away: readonly number[]          // 客队当前已选球员 ID（0–5 人）
  available: readonly number[]     // 当前所有合法可选 / 可禁的球员 ID（已排除已选与已禁）
  turn: number                     // 当前总手数索引（0-based：普通模式 0..9，BP 模式 0..19）
  bans?: readonly number[]         // （可选）当前已被禁用的球员 ID 列表
  seed?: string                    // （可选）本局确定性随机种子
  pool: {
    players: readonly Player[]     // 当前池全量只读球员列表
    playerMap: Map<number, Player> // 按 playerId 快速查球员对象
    isMixed: boolean               // 是否混合池
  }
}
```

### 每个 `Player` 对象的核心字段

所有球员均已完成统一画像标准化，请优先使用 `p.profile`（最干净、两池统一口径）：

```ts
interface Player {
  id: number
  name: string                     // 英文名，如 'Nikola Jokic'
  team: string                     // 球队缩写
  position: 'G' | 'F' | 'C'        // 粗略大类位置
  heightCm: number                 // 身高（cm）
  ovr: number                      // 统一总评（66–99，与 profile.ovr 相同）
  pts: number; reb: number; ast: number; stl: number; blk: number; ts: number
  per36?: {
    load?: number | null           // 每 36 分钟持球负荷（1978 年前 5 位历史巨星可能为 null，需用 pts/ast 估算）
    tpa?: number | null
    reb?: number | null
    blk?: number | null
    stl?: number | null
  }
  ratings2k?: {
    ovr: number
    pos1: 'PG' | 'SG' | 'SF' | 'PF' | 'C' | null
    pos2: 'PG' | 'SG' | 'SF' | 'PF' | 'C' | null
    archetype?: string | null
  } | null
  profile: {
    source: '2k' | 'calibrated-current' | 'calibrated-mixed'
    pos5: 'PG' | 'SG' | 'SF' | 'PF' | 'C'          // 统一主位置
    pos2: 'PG' | 'SG' | 'SF' | 'PF' | 'C' | null   // 统一副位置（如 Luka PG/SG、Wemby C/PF）
    ovr: number                                    // 66–99
    ratings: {                                     // 七维统一 0–99 能力画像
      creation: number | null      // 持球创造 / 自主攻坚
      outside: number | null       // 外线投射 / 三分空间
      playmaking: number | null    // 组织串联 / 传球视野
      efficiency: number | null    // 终结效率 / 投篮把握度
      interiorDef: number | null   // 内线护框 / 篮下防守
      perimeterDef: number | null  // 外线防守 / 领防横移
      rebounding: number | null    // 篮板保护
    }
    traits: {                      // 统一展示与结构标签
      isHighLoad: boolean          // 高持球负荷大核（现役 >=24.5 / 混合 >=27.5）
      isCreator: boolean           // 合格组织核心（playmaking >= 78）
      isShooter: boolean           // 合格外线射手（outside >= 80）
      isRimAnchor: boolean         // 大个子护框核心（PF/C 且 interiorDef >= 78）
      isRebounder: boolean         // 篮板核心（rebounding >= 78）
      isNonSpacingCenter: boolean  // 无三分纯中锋（pos5==='C' 且非射手且 outside < 72）
    }
    highLoadCutoff: number         // 24.5（现役）或 27.5（混合）
  }
}
```

---

## 4. 选秀顺位与 NBA 实战建队规则（供你制定执教策略）

### 4.1 两种赛制顺位（均须支持）
1. **普通 10 手蛇形选秀（无 Ban）**：
   `主1 → 客2 → 主2 → 客2 → 主2 → 客1`（`turn = 0..9`，客队在 1–2 手、5–6 手有双连选，主队在 3–4 手、7–8 手有双连选）。
2. **20 手两轮 BP 禁选（各 5 禁 5 选）**：
   - **一轮禁（turn 0–3）**：主 → 客 → 主 → 客（共 4 禁）
   - **一轮选（turn 4–9）**：主 → 客 → 客 → 主 → 主 → 客（每队先选 3 人）
   - **二轮禁（turn 10–15）**：主 → 客 → 客 → 主 → 主 → 客（每队再禁 3 人，共 6 禁）
   - **二轮选（turn 16–19）**：主 → 客 → 客 → 主（每队补齐最后 2 人）

### 4.2 最终首发排阵与实战建队要点
选满 5 人后，系统会统一调用 **最优首发自动排阵**（按每个球员的 `pos5 / pos2` 最小化最大跨位距离与总错位代价），然后从 **四个维度** 综合评判双方阵容：

1. **个人战力与五位置专精对位**：
   - PG 重组织/创造/投射，SG 重创造/投射/效率，SF 重外防/篮板/全面性，PF 重篮板/护框/终结，C 重护框/篮板/终结。
   - **严忌严重位置冲突**（例如选出 3 名纯 C 或 3 名纯 PG 会导致无法完美落位、被严重扣错位分）；善用双位置摇摆人（如 `PG/SG`、`SF/PF`、`PF/C`）可以大幅提升选人弹性。
2. **团队七维攻防均衡**：
   - 持球创造、外线空间、篮下防守、外线防守、组织串联、篮板保护、进攻效率七项缺一不可；其中护框/组织/创造更看重队内顶配核心上限，外线空间/效率/外防看重五人整体下限。
3. **阵容化学反应与结构互补（连续平滑评估，无投机阈值）**：
   - **必须有合格主控**（高 `playmaking` 峰值核心），不要靠 5 个普通传球锋线硬凑组织；
   - **外线空间充裕**（3–5 名高 `outside` 球员拉开空间），严忌 **2 名以上无三分中锋** 造成禁区拥堵；
   - **内线护框与篮板兜底**，同时避免全队平均身高过矮（如五后卫）；
   - **控制球权过载**：3 名以上超高持球负荷大核同场（或全队总负荷过高）会出现球权递减惩罚，适度搭配低负荷顶级 3D / 护框蓝领往往胜率更高。
4. **非线性攻防相克与 BP 博弈**：
   - **攻防针对**：对手篮下护框薄弱时强化突破终结；对手外防薄弱时拉满三分空间；对手缺少强主控时强化外线领防压迫；对手篮板偏弱时建立内线体型压制。
   - **位置稀缺性与前瞻（VORP）**：某位置顶级球星断层严重时优先抢占；双连选窗口注意组合规划。
   - **两阶段 Ban 策略**：
     - **一轮禁（turn 0–3）**：封锁版本断层超巨或后手最怕的稀缺核心（同时注意不要盲目禁掉自己高顺位能稳拿的头号王牌）；
     - **二轮禁（turn 10–15）**：此时双方均已选出 3 人，**精准侦测对手尚缺的位置（如缺 C、缺 PG 或缺射手/护框）**，定点封锁该位置剩余最强且最适配对手的候选人，同时避免误伤自己急需补齐的位置池！

---

## 5. 交付要求

1. 请直接输出**完整、可直接保存运行**的 `coach.js` 代码（单个纯 ES Module 文件，无任何 `import`）。
2. 代码顶部用简洁注释说明你的 **BP 执教哲学、Pick 评分模型、Ban 博弈逻辑与位置匹配算法**。
3. 请自行检查以下边界安全：
   - 同时兼容 **现役池（402 人）** 与 **混合池（142 人）**；
   - 同时兼容 **普通 10 手蛇形** 与 **BP 20 手禁选**；
   - 绝不修改传入的 `draftState` / `pool`；
   - 任何情况下返回值 `playerId` 必定严格存在于 `draftState.available` 中，且单步同步耗时 `< 120ms`。
