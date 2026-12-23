/**
 * 会话级 agent 文件选择的纯函数集。
 *
 * 设计要点：选择状态只存在于内存 Map（sessionId → Set<entryId>），会话销毁即清理。
 * 与 dsh-mysql 的会话级数据源选择一致，「只给本次会话使用」不落盘，
 * 因此不会在别的会话或下次启动后意外生效。
 */

/**
 * 读取某会话当前选中的条目 ID（按配置项过滤掉已被删除的条目）。
 * 未记录过的会话视为「未选择」——不会自动选中任何文件。
 */
export function resolveSelectedIds(entries, sessionId, selections) {
  if (typeof sessionId !== 'string' || !sessionId) return []
  const selected = selections.get(sessionId)
  if (selected === undefined) return []
  const configured = new Set((Array.isArray(entries) ? entries : []).map((entry) => entry.id))
  for (const id of selected) {
    if (!configured.has(id)) selected.delete(id)
  }
  return [...selected]
}

/**
 * 原子替换某会话的选中集合（支持空数组 = 全部取消）。
 * 传入未配置的条目 ID 时拒绝，避免 UI 状态与配置漂移。
 */
export function replaceSelectedIds(entries, sessionId, ids, selections) {
  if (typeof sessionId !== 'string' || !sessionId) {
    return { ok: false, error: '缺少会话标识，无法保存本会话的 agent 文件选择' }
  }
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !id)) {
    return { ok: false, error: 'agent 文件选择必须是有效的条目 ID 数组' }
  }
  const configured = new Set((Array.isArray(entries) ? entries : []).map((entry) => entry.id))
  const next = [...new Set(ids)]
  const missing = next.find((id) => !configured.has(id))
  if (missing !== undefined) {
    return { ok: false, error: 'agent 文件不存在：' + missing + '（可能已被删除，请刷新后重试）' }
  }
  selections.set(sessionId, new Set(next))
  return { ok: true, entryIds: next }
}

/** 删除配置项时，把它从所有会话的选择中摘掉。 */
export function removeSelectedId(entryId, selections) {
  for (const selected of selections.values()) selected.delete(entryId)
}