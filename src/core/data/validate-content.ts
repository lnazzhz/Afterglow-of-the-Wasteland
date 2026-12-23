/**
 * 内容数据表校验（W3–W7 新增的九张表，以及 constants 里新增的段）。
 *
 * 与 validate.ts 分开放，是为了让「底座表」和「内容表」各自保持可读。
 * 两份校验都由 validateTables 统一调用，任何一条不通过，游戏启动时直接报错。
 */

import type { Tables, EnemyClassId, MutationLineId, RegionStateId } from '../types.ts'
import type { Issue } from './validate.ts'

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function nonEmpty(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0
}

/** 文案里只允许出现指定的占位符，否则战报会留下没替换的花括号 */
const PLACEHOLDER = /\{([a-z_]+)\}/g

function unknownPlaceholders(text: string, allowed: string[]): string[] {
  const out: string[] = []
  for (const m of text.matchAll(PLACEHOLDER)) {
    if (!allowed.includes(m[1])) out.push(m[1])
  }
  return out
}

export function validateContentTables(t: Tables): Issue[] {
  const issues: Issue[] = []
  const add = (table: string, path: string, message: string) => {
    issues.push({ table, path, message })
  }

  const resIds = new Set(t.resources.resources.map((r) => r.id))
  const facIds = new Set(t.facilities.facilities.map((f) => f.id))
  const slotSet = new Set(t.items.slots)
  const rarityIds = new Set(t.loot.rarities.map((r) => r.id))
  const matIds = new Set(t.gear.materials.map((m) => m.id))
  const baseIds = new Set(t.gear.bases.map((b) => b.id))
  const enemyIds = new Set(t.enemies.enemies.map((e) => e.id))
  const attrIds = new Set(t.attributes.attributes.map((a) => a.id))

  /** 花费表的键必须是资源、瓶盖或稀有材料 */
  const checkCost = (table: string, path: string, cost: Record<string, number> | undefined, optional = false) => {
    if (cost === undefined && optional) return
    if (!cost || typeof cost !== 'object') {
      add(table, path, '缺失')
      return
    }
    for (const [k, v] of Object.entries(cost)) {
      if (k !== 'caps' && !resIds.has(k) && !matIds.has(k)) add(table, `${path}.${k}`, '引用了不存在的资源或材料')
      if (!isFiniteNumber(v) || v <= 0) add(table, `${path}.${k}`, '必须是正数')
    }
  }

  // ---------- constants 新增段 ----------
  const c = t.constants
  const conditions = ['trauma', 'infection', 'hunger', 'thirst', 'radiation'] as const
  for (const k of conditions) {
    const th = c.survival.thresholds?.[k]
    if (!th) {
      add('constants', `survival.thresholds.${k}`, '缺少该卡点的阈值')
      continue
    }
    if (!isFiniteNumber(th.warn) || !isFiniteNumber(th.danger)) add('constants', `survival.thresholds.${k}`, 'warn 与 danger 必须是数字')
    else {
      if (th.warn < 0 || th.danger > 100) add('constants', `survival.thresholds.${k}`, '阈值必须在 [0,100]')
      if (th.warn >= th.danger) add('constants', `survival.thresholds.${k}`, 'warn 必须小于 danger（五条卡点各自独立）')
    }
  }
  // 饥渴里的饥饿与口渴阈值相同是有意的；只禁止五条卡点全部撞成同一组阈值
  if (new Set(conditions.map((k) => `${c.survival.thresholds[k].warn}/${c.survival.thresholds[k].danger}`)).size < 2) {
    add('constants', 'survival.thresholds', '五条卡点的阈值不应全部相同')
  }
  if (!Array.isArray(c.power.priority)) {
    add('constants', 'power.priority', '缺失')
  } else {
    for (const id of c.power.priority) if (!facIds.has(id)) add('constants', 'power.priority', `引用了不存在的设施：${id}`)
    for (const f of t.facilities.facilities) {
      if (f.powerUse > 0 && !c.power.priority.includes(f.id)) add('constants', 'power.priority', `用电设施 ${f.id} 没有出现在供电顺序里`)
    }
  }
  const cb = c.combat
  if (!isFiniteNumber(cb.roundsMin) || !isFiniteNumber(cb.roundsMax) || cb.roundsMin < 3 || cb.roundsMax > 6 || cb.roundsMin > cb.roundsMax) {
    add('constants', 'combat.roundsMin / roundsMax', '回合数必须在 3–6 之间，且 Min 不大于 Max')
  }
  for (const k of ['varianceMin', 'varianceMax', 'defenseK', 'critChance', 'critMult', 'atkPerPower'] as const) {
    if (!isFiniteNumber(cb[k]) || cb[k] <= 0) add('constants', `combat.${k}`, '必须是正数')
  }
  if (isFiniteNumber(cb.varianceMax) && isFiniteNumber(cb.varianceMin) && cb.varianceMin > cb.varianceMax) {
    add('constants', 'combat.variance', 'varianceMin 不得大于 varianceMax')
  }
  if (!Array.isArray(c.tactics.list) || c.tactics.list.length === 0) {
    add('constants', 'tactics.list', '至少需要一种战术预设')
  } else {
    const seen = new Set<string>()
    for (const tac of c.tactics.list) {
      if (seen.has(tac.id)) add('constants', `tactics.${tac.id}`, 'id 重复')
      seen.add(tac.id)
      if (!nonEmpty(tac.name) || !nonEmpty(tac.desc)) add('constants', `tactics.${tac.id}`, '名称与说明不能为空')
    }
  }
  for (const r of t.resources.resources) {
    if (r.tradable && !isFiniteNumber(c.trade.pricePerUnit?.[r.id])) add('constants', `trade.pricePerUnit.${r.id}`, '可交易资源缺少单价')
  }
  for (const mode of ['easy', 'standard', 'advanced', 'wasteland'] as const) {
    if (!c.death?.[mode]) add('constants', `death.${mode}`, '缺少该难度的战败规则')
  }
  for (const id of c.death.standard.attributes) {
    if (!attrIds.has(id)) add('constants', 'death.standard.attributes', `引用了不存在的属性：${id}`)
  }
  if (!isFiniteNumber(c.survival.staminaRegenPerHour) || c.survival.staminaRegenPerHour < 0) {
    add('constants', 'survival.staminaRegenPerHour', '必须 >= 0')
  }

  // ---------- actions ----------
  const act = t.actions
  if (!Array.isArray(act.actions) || act.actions.length === 0) {
    add('actions', 'actions', '至少需要一种行动')
  } else {
    const seen = new Set<string>()
    for (const a of act.actions) {
      if (seen.has(a.id)) add('actions', `actions.${a.id}`, 'id 重复')
      seen.add(a.id)
      if (!nonEmpty(a.name) || !nonEmpty(a.desc)) add('actions', `actions.${a.id}`, '名称与说明不能为空')
      if (!isFiniteNumber(a.durationSec) || a.durationSec <= 0) add('actions', `actions.${a.id}.durationSec`, '必须是正数')
      if (!isFiniteNumber(a.staminaCost) || a.staminaCost < 0) add('actions', `actions.${a.id}.staminaCost`, '必须 >= 0')
    }
    for (const required of ['scavenge', 'patrol', 'rest', 'listen']) {
      if (!seen.has(required)) add('actions', 'actions', `缺少必需的行动：${required}`)
    }
  }
  if (!isFiniteNumber(act.scavenge?.yieldRatio) || act.scavenge.yieldRatio <= 0) add('actions', 'scavenge.yieldRatio', '必须是正数')
  for (const sec of ['scavenge', 'patrol'] as const) {
    const s = act[sec]
    if (s.capsMin > s.capsMax) add('actions', `${sec}.caps`, 'capsMin 不得大于 capsMax')
    if (s.gearDropChance < 0 || s.gearDropChance > 1) add('actions', `${sec}.gearDropChance`, '必须在 [0,1]')
  }
  const ex = act.expedition
  if (!isFiniteNumber(ex.daysMin) || !isFiniteNumber(ex.daysMax) || ex.daysMin <= 0 || ex.daysMin > ex.daysMax) {
    add('actions', 'expedition.days', 'daysMin 必须为正且不大于 daysMax')
  }
  checkCost('actions', 'expedition.supplyPerSurvivor', ex.supplyPerSurvivor)

  // ---------- gear ----------
  const g = t.gear
  for (const rid of rarityIds) {
    if (!isFiniteNumber(g.rarityMult[rid]) || g.rarityMult[rid] <= 0) add('gear', `rarityMult.${rid}`, '缺少该稀有度的战力倍率')
  }
  if (!isFiniteNumber(g.condition.dropMin) || !isFiniteNumber(g.condition.dropMax) || g.condition.dropMin < 0 || g.condition.dropMin >= g.condition.dropMax || g.condition.dropMax > 100) {
    add('gear', 'condition', 'dropMin / dropMax 必须满足 0 <= dropMin < dropMax <= 100')
  }
  const weaponKeys = new Set(Object.keys(t.enemies.templates.weaponLines))
  for (const [baseId, cls] of Object.entries(g.weaponClassById)) {
    if (baseId === 'note') continue
    if (!baseIds.has(baseId)) add('gear', `weaponClassById.${baseId}`, '引用了不存在的装备')
    if (!weaponKeys.has(cls)) add('gear', `weaponClassById.${baseId}`, `战报里没有 ${cls} 这一组动作句`)
  }
  const statSet = new Set(['atk', 'def', 'gather', 'hp', 'crit', 'infectionResist', 'radResist'])
  const affixIds = new Set<string>()
  for (const a of g.affixes) {
    if (affixIds.has(a.id)) add('gear', `affixes.${a.id}`, 'id 重复')
    affixIds.add(a.id)
    if (!nonEmpty(a.name)) add('gear', `affixes.${a.id}.name`, '不能为空')
    if (!statSet.has(a.stat)) add('gear', `affixes.${a.id}.stat`, `未知的属性：${a.stat}`)
    if (!isFiniteNumber(a.value) || a.value <= 0) add('gear', `affixes.${a.id}.value`, '必须是正数')
    if (a.slots.length === 0) add('gear', `affixes.${a.id}.slots`, '至少要能装到一个槽位')
    for (const s of a.slots) if (!slotSet.has(s)) add('gear', `affixes.${a.id}.slots`, `不存在的槽位：${s}`)
  }
  for (const b of g.bases) {
    const p = `bases.${b.id || '(no-id)'}`
    if (!nonEmpty(b.id)) add('gear', 'bases[].id', '不能为空')
    if (!nonEmpty(b.name)) add('gear', `${p}.name`, '不能为空')
    if (!nonEmpty(b.desc)) add('gear', `${p}.desc`, '描述不能为空（G2：一个细节加一句吐槽）')
    if (!slotSet.has(b.slot)) add('gear', `${p}.slot`, `不存在的槽位：${b.slot}`)
    if (!Number.isInteger(b.tier) || b.tier < 1 || b.tier > 5) add('gear', `${p}.tier`, 'tier 必须是 1–5')
    if (!isFiniteNumber(b.power) || b.power < 0) add('gear', `${p}.power`, '必须 >= 0')
    if (!['scrap', 'prewar', 'alien'].includes(b.origin)) add('gear', `${p}.origin`, '必须是 scrap / prewar / alien')
  }
  for (const slot of t.items.slots) {
    if (!g.bases.some((b) => b.slot === slot)) add('gear', 'bases', `槽位 ${slot} 没有任何装备`)
  }
  for (const m of g.materials) {
    if (!nonEmpty(m.id) || !nonEmpty(m.name)) add('gear', 'materials', '材料的 id 与名称不能为空')
  }

  // ---------- mutations ----------
  const mu = t.mutations
  const lineIds = new Set(t.items.variants.list)
  for (const line of t.items.variants.list) {
    const cfg = mu.lines[line as MutationLineId]
    if (!cfg) {
      add('mutations', `lines.${line}`, '缺少该路线的配置')
      continue
    }
    if (!nonEmpty(cfg.name) || !nonEmpty(cfg.origin)) add('mutations', `lines.${line}`, '名称与来源不能为空')
    if (!isFiniteNumber(cfg.dropChance) || cfg.dropChance <= 0 || cfg.dropChance > 1) add('mutations', `lines.${line}.dropChance`, '必须在 (0,1]')
  }
  for (const key of Object.keys(mu.lines)) {
    if (!lineIds.has(key)) add('mutations', `lines.${key}`, `items.json 的变异路线里没有 ${key}`)
  }
  const mutIds = new Set<string>()
  const tiersSeen = new Set<string>()
  for (const m of mu.list) {
    if (mutIds.has(m.id)) add('mutations', `list.${m.id}`, 'id 重复')
    mutIds.add(m.id)
    if (!lineIds.has(m.line)) add('mutations', `list.${m.id}.line`, `未知的变异路线：${m.line}`)
    if (!Number.isInteger(m.tier) || m.tier < 1 || m.tier > 5) add('mutations', `list.${m.id}.tier`, 'tier 必须是 1–5')
    if (!isFiniteNumber(m.power) || m.power <= 0) add('mutations', `list.${m.id}.power`, '必须是正数')
    if (!nonEmpty(m.desc)) add('mutations', `list.${m.id}.desc`, '描述不能为空')
    const key = `${m.line}:${m.tier}`
    if (tiersSeen.has(key)) add('mutations', `list.${m.id}`, `同一路线同一档出现了两枚变异：${key}`)
    tiersSeen.add(key)
  }
  if (!nonEmpty(mu.confirmWarning)) add('mutations', 'confirmWarning', '装载前必须给出不可卸下的警告')

  // ---------- enemies ----------
  const en = t.enemies
  const classIds = new Set<EnemyClassId>()
  for (const cl of en.classes) {
    classIds.add(cl.id)
    if (!nonEmpty(cl.name)) add('enemies', `classes.${cl.id}.name`, '不能为空')
    for (const kind of ['attack', 'hurt'] as const) {
      const lines = cl.lines[kind]
      if (!Array.isArray(lines) || lines.length < 3) add('enemies', `classes.${cl.id}.lines.${kind}`, '每类敌人至少 3 组动作句')
      for (const line of lines ?? []) {
        const bad = unknownPlaceholders(line, ['enemy', 'dmg'])
        if (bad.length > 0) add('enemies', `classes.${cl.id}.lines.${kind}`, `未知占位符：${bad.join(', ')}`)
      }
    }
  }
  for (const need of ['raider', 'mutant', 'alien']) {
    if (!classIds.has(need as EnemyClassId)) add('enemies', 'classes', `缺少敌人类别：${need}`)
  }
  for (const e of en.enemies) {
    const p = `enemies.${e.id || '(no-id)'}`
    if (!nonEmpty(e.id)) add('enemies', 'enemies[].id', '不能为空')
    if (!nonEmpty(e.name)) add('enemies', `${p}.name`, '不能为空')
    if (!classIds.has(e.class)) add('enemies', `${p}.class`, `未知的敌人类别：${e.class}`)
    if (!Number.isInteger(e.depth) || e.depth < 1 || e.depth > 5) add('enemies', `${p}.depth`, 'depth 必须是 1–5')
    for (const k of ['power', 'hp', 'atk'] as const) {
      if (!isFiniteNumber(e[k]) || e[k] <= 0) add('enemies', `${p}.${k}`, '必须是正数')
    }
    if (!isFiniteNumber(e.def) || e.def < 0) add('enemies', `${p}.def`, '必须 >= 0')
    if (!Array.isArray(e.appear) || e.appear.length === 0) add('enemies', `${p}.appear`, '缺少登场句')
    if (!Array.isArray(e.down) || e.down.length === 0) add('enemies', `${p}.down`, '缺少倒下句')
  }
  const tp = en.templates
  for (const [k, lines] of Object.entries(tp.weaponLines)) {
    if (!Array.isArray(lines) || lines.length < 3) add('enemies', `templates.weaponLines.${k}`, '每类武器至少 3 组动作句')
  }
  for (const k of ['crit', 'playerHurt', 'graze', 'victory', 'defeat', 'draw'] as const) {
    if (!Array.isArray(tp[k]) || tp[k].length === 0) add('enemies', `templates.${k}`, '缺少句式')
  }
  for (const k of ['intro', 'win', 'lose'] as const) {
    if (!Array.isArray(tp.recovery[k]) || tp.recovery[k].length === 0) add('enemies', `templates.recovery.${k}`, '缺少句式')
  }
  const allTemplates: string[] = [
    ...Object.values(tp.weaponLines).flat(),
    ...tp.crit,
    ...tp.playerHurt,
    ...tp.graze,
    ...tp.victory,
    ...tp.defeat,
    ...tp.draw,
    ...tp.recovery.intro,
    ...tp.recovery.win,
    ...tp.recovery.lose,
  ]
  for (const line of allTemplates) {
    const bad = unknownPlaceholders(line, ['enemy', 'weapon', 'dmg'])
    if (bad.length > 0) add('enemies', 'templates', `未知占位符：${bad.join(', ')}（${line}）`)
  }

  // ---------- regions ----------
  const rg = t.regions
  for (const need of ['contested', 'cleared', 'fallen'] as RegionStateId[]) {
    const s = rg.states[need]
    if (!s) {
      add('regions', `states.${need}`, '缺少该区域状态')
      continue
    }
    if (!nonEmpty(s.name) || !nonEmpty(s.desc)) add('regions', `states.${need}`, '名称与说明不能为空')
  }
  const depths = new Set<number>()
  for (const r of rg.regions) {
    const p = `regions.${r.id || r.depth}`
    if (depths.has(r.depth)) add('regions', p, `深度 ${r.depth} 重复`)
    depths.add(r.depth)
    if (!nonEmpty(r.name) || !nonEmpty(r.desc)) add('regions', p, '名称与描述不能为空')
    if (!isFiniteNumber(r.minPower) || r.minPower < 0) add('regions', `${p}.minPower`, '必须 >= 0')
    if (r.enemies.length === 0) add('regions', `${p}.enemies`, '至少要有一种敌人')
    for (const id of r.enemies) if (!enemyIds.has(id)) add('regions', `${p}.enemies`, `引用了不存在的敌人：${id}`)
    for (const [m, chance] of Object.entries(r.materials)) {
      if (!matIds.has(m)) add('regions', `${p}.materials`, `引用了不存在的材料：${m}`)
      if (!isFiniteNumber(chance) || chance < 0 || chance > 1) add('regions', `${p}.materials.${m}`, '概率必须在 [0,1]')
    }
  }
  for (let d = 1; d <= 5; d++) {
    if (!depths.has(d)) add('regions', 'regions', `缺少深度 ${d} 的区域`)
  }
  for (const id of rg.fallenByDisasters) {
    if (!t.disasters.shared.some((x) => x.id === id)) add('regions', 'fallenByDisasters', `引用了不存在的灾变：${id}`)
  }

  // ---------- survivors ----------
  const sv = t.survivors
  const jobIds = new Set<string>()
  for (const j of sv.jobs) {
    if (jobIds.has(j.id)) add('survivors', `jobs.${j.id}`, 'id 重复')
    jobIds.add(j.id)
    if (!nonEmpty(j.name) || !nonEmpty(j.desc)) add('survivors', `jobs.${j.id}`, '名称与说明不能为空')
  }
  for (const need of ['farmer', 'craftsman', 'medic', 'sentry']) {
    if (!jobIds.has(need)) add('survivors', 'jobs', `缺少职业：${need}`)
  }
  for (const k of ['family', 'given', 'nicknames'] as const) {
    if (!Array.isArray(sv.names[k]) || sv.names[k].length === 0) add('survivors', `names.${k}`, '姓名表不能为空')
  }

  // ---------- recipes ----------
  const rc = t.recipes
  const itemIds = new Set(rc.consumables.map((x) => x.id))
  const consIds = new Set<string>()
  for (const x of rc.consumables) {
    if (consIds.has(x.id)) add('recipes', `consumables.${x.id}`, 'id 重复')
    consIds.add(x.id)
    if (!nonEmpty(x.name) || !nonEmpty(x.desc)) add('recipes', `consumables.${x.id}`, '名称与描述不能为空')
    if (!['antibiotic', 'radMedicine', 'heal', 'restoreCap'].includes(x.use)) add('recipes', `consumables.${x.id}.use`, '未知的用途')
    if (x.use === 'restoreCap' && !attrIds.has(x.restores ?? '')) add('recipes', `consumables.${x.id}.restores`, '引用了不存在的属性')
  }
  const recipeIds = new Set<string>()
  for (const r of rc.recipes) {
    if (recipeIds.has(r.id)) add('recipes', `recipes.${r.id}`, 'id 重复')
    recipeIds.add(r.id)
    if (!nonEmpty(r.name)) add('recipes', `recipes.${r.id}.name`, '不能为空')
    if (Boolean(r.gear) === Boolean(r.item)) add('recipes', `recipes.${r.id}`, 'gear 与 item 必须且只能指定一个')
    if (r.gear && !baseIds.has(r.gear)) add('recipes', `recipes.${r.id}.gear`, `引用了不存在的装备：${r.gear}`)
    if (r.item && !itemIds.has(r.item)) add('recipes', `recipes.${r.id}.item`, `引用了不存在的消耗品：${r.item}`)
    if (!Number.isInteger(r.workshop) || r.workshop < 0 || r.workshop > t.facilities.maxLevel) add('recipes', `recipes.${r.id}.workshop`, '工坊等级超出范围')
    checkCost('recipes', `recipes.${r.id}.cost`, r.cost)
  }
  checkCost('recipes', 'reverseEngineering.cost', rc.reverseEngineering.cost)

  // ---------- quests ----------
  const q = t.quests
  const questIds = new Set<string>()
  const mainDungeons = new Set(q.dungeons.filter((d) => d.kind === 'main').map((d) => d.id))
  for (const m of q.main) {
    if (questIds.has(m.id)) add('quests', `main.${m.id}`, 'id 重复')
    questIds.add(m.id)
    if (!nonEmpty(m.title) || !nonEmpty(m.brief)) add('quests', `main.${m.id}`, '标题与说明不能为空')
    const o = m.objective
    if (!['equip_slot', 'win_battle', 'rest', 'facility', 'facilities', 'listen', 'power', 'population', 'clear_dungeon'].includes(o.type)) {
      add('quests', `main.${m.id}.objective.type`, `未知的目标类型：${o.type}`)
    }
    if (o.type === 'facility' && !facIds.has(o.id ?? '')) add('quests', `main.${m.id}`, '引用了不存在的设施')
    if (o.type === 'facilities') for (const id of o.ids ?? []) if (!facIds.has(id)) add('quests', `main.${m.id}`, `引用了不存在的设施：${id}`)
    if (o.type === 'equip_slot' && !slotSet.has(o.slot ?? '')) add('quests', `main.${m.id}`, '引用了不存在的槽位')
    if (o.type === 'clear_dungeon' && !mainDungeons.has(o.dungeonId ?? '')) add('quests', `main.${m.id}`, '引用了不存在的主线副本')
    if (o.type === 'clear_dungeon') {
      const d = q.dungeons.find((x) => x.id === o.dungeonId)
      if (d && d.kind !== 'main') add('quests', `main.${m.id}`, '主线任务只能指向主线副本')
    }
    const rw = m.reward
    checkCost('quests', `main.${m.id}.reward.resources`, rw.resources, true)
    checkCost('quests', `main.${m.id}.reward.materials`, rw.materials, true)
  }
  const dungeonIds = new Set<string>()
  for (const d of q.dungeons) {
    if (dungeonIds.has(d.id)) add('quests', `dungeons.${d.id}`, 'id 重复')
    dungeonIds.add(d.id)
    if (!nonEmpty(d.name) || !nonEmpty(d.desc)) add('quests', `dungeons.${d.id}`, '名称与描述不能为空')
    if (!['main', 'side'].includes(d.kind)) add('quests', `dungeons.${d.id}.kind`, 'kind 必须是 main 或 side')
    if (d.kind === 'main' && !q.main.some((m) => m.objective.dungeonId === d.id)) add('quests', `dungeons.${d.id}`, '主线副本必须被一条主线任务引用')
    if (d.kind === 'side' && !(isFiniteNumber(d.intelCost) && d.intelCost > 0)) add('quests', `dungeons.${d.id}.intelCost`, '支线副本必须用情报解锁')
    if (d.encounters.length === 0) add('quests', `dungeons.${d.id}.encounters`, '副本至少要有一场战斗')
    for (const id of d.encounters) if (!enemyIds.has(id)) add('quests', `dungeons.${d.id}.encounters`, `引用了不存在的敌人：${id}`)
    if (d.reward.gear && !baseIds.has(d.reward.gear)) add('quests', `dungeons.${d.id}.reward.gear`, '引用了不存在的装备')
    if (d.reward.gearRarity && !rarityIds.has(d.reward.gearRarity)) add('quests', `dungeons.${d.id}.reward.gearRarity`, '引用了不存在的稀有度')
    checkCost('quests', `dungeons.${d.id}.reward.resources`, d.reward.resources, true)
    checkCost('quests', `dungeons.${d.id}.reward.materials`, d.reward.materials, true)
  }
  if (q.intro.lines.length === 0) add('quests', 'intro.lines', '开场播报不能为空')
  if (!nonEmpty(q.intro.skipLabel)) add('quests', 'intro.skipLabel', '开场播报必须可以跳过')
  if (q.ending.victory.length === 0) add('quests', 'ending.victory', '缺少结局文本')

  // ---------- radio ----------
  const stationIds = new Set<string>()
  for (const s of t.radio.stations) {
    if (stationIds.has(s.id)) add('radio', `stations.${s.id}`, 'id 重复')
    stationIds.add(s.id)
    if (!nonEmpty(s.name) || !nonEmpty(s.host) || !nonEmpty(s.desc)) add('radio', `stations.${s.id}`, '名称、主播与说明不能为空')
    if (s.daily.length === 0) add('radio', `stations.${s.id}.daily`, '每日播报池不能为空')
    if (s.minRadioLevel < 0 || s.minRadioLevel > t.facilities.maxLevel) add('radio', `stations.${s.id}.minRadioLevel`, '超出无线电台等级范围')
    for (const id of Object.keys(s.disaster)) {
      if (!t.disasters.shared.some((x) => x.id === id)) add('radio', `stations.${s.id}.disaster`, `引用了不存在的灾变：${id}`)
    }
  }
  if (t.radio.stations.length !== 3) add('radio', 'stations', '必须正好有三座电台')
  for (const line of ['daily', 'lowSanity', 'stageUp', 'fallen'] as const) {
    if (!Array.isArray(t.radio.stations[0][line])) add('radio', `stations.${line}`, '缺失')
  }

  // ---------- achievements ----------
  {
    const seen = new Set<string>()
    for (const a of t.achievements.list) {
      if (seen.has(a.id)) add('achievements', `list.${a.id}`, 'id 重复')
      seen.add(a.id)
      if (!nonEmpty(a.name) || !nonEmpty(a.desc)) add('achievements', `list.${a.id}`, '名称与说明不能为空')
    }
  }

  return issues
}
