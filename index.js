/**
 * dsh-agent-files —— Host 侧插件（单一行挂载，见 cordis.patch.yml）。
 *
 * 职责：
 *  1. 配置存储：$DSH_HOME/storages/dsh-agent-files/agents.json 持久化
 *     - 多份 agent 文件条目（显示名称 / 绝对路径 / 说明）；
 *     - 全局 Agent 内容：直接编写文本、上传文件的文本副本、内置编译测试开关；
 *  2. 会话级选择：sessionId → Set<entryId>，只存在于内存；由输入栏「Agent 文件」按钮
 *     经 Typert RPC 立即增删，会话销毁或插件卸载即清理 —— 选择严格「只给本次会话使用」；
 *  3. 全局 Agent：编写的文本与上传文件内容对所有会话自动注入；内置「开发完成后编译测试」
 *     开关以 systemPrompt.section 呈现，合并并替代独立的 dsh-compile-test-switch 插件；
 *  4. 上下文注入：systemPrompt.context 区块在每次提示词装配时把全局 Agent 内容与当前会话
 *     选中文件的完整文本注入运行时上下文（不写入系统提示词前缀，切换文件不会让前缀缓存失效）；
 *     文件内容按 mtime/size 缓存，文件改动后下一次装配自动读到新内容；
 *  5. 提供 `agentFiles` 服务（Typert 网关）：条目 CRUD、全局内容读写/上传、路径探测、
 *     内容预览、会话选择与编译测试开关。
 *
 * 只通过 ctx API 使用宿主能力，不 import 任何 @deepseek-ai 运行时包。
 */

import { promises as fsp, readFileSync, statSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { resolveSelectedIds, replaceSelectedIds, removeSelectedId } from './selection.js'

export const name = 'dsh-agent-files'

/**
 * 依赖 systemPrompt：应用启动时本插件可能先于 systemPrompt 行挂载，
 * 若不在 inject 里声明，ctx.get('systemPrompt') 会是 undefined，注入会被静默跳过。
 * 声明后 cordis 等该服务就绪再调用 apply()。
 */
export const inject = ['systemPrompt']

/** 单个文件注入上限（字符）。超出部分截断并在上下文里注明。 */
const MAX_FILE_CHARS = 60000
/** 一次装配里所有选中文件的合计上限（字符）。 */
const MAX_TOTAL_CHARS = 160000
/** 可预配置的条目上限，避免设置页无限增长。 */
const MAX_ENTRIES = 100
/** 全局 Agent「编写内容」上限（字符）。 */
const MAX_GLOBAL_TEXT_CHARS = 60000
/** 全局 Agent 单个上传文件的文本上限（字符）。 */
const MAX_GLOBAL_FILE_CHARS = 60000
/** 全局 Agent 上传文件个数上限。 */
const MAX_GLOBAL_FILES = 20
/** 全局 Agent 编写内容 + 上传文件的合计上限（字符）。 */
const MAX_GLOBAL_TOTAL_CHARS = MAX_TOTAL_CHARS
/** 上传文件名长度上限。 */
const MAX_GLOBAL_NAME_CHARS = 128
/** 运行时上下文区块顺序：排在 MySQL 区块（200）之前。 */
const CONTEXT_ORDER = 195
/** 文本缓存条目上限。 */
const TEXT_CACHE_LIMIT = 200
/** 文件浏览器单层最多返回的条目数。 */
const MAX_DIR_ENTRIES = 500
/** 超过该字节数时在设置页提示「注入可能被截断」。 */
const SIZE_WARN_BYTES = 60000

/** 内置「编译测试开关」的策略文本（原 dsh-compile-test-switch 插件）。 */
const SKIP_COMPILE_TEST_SECTION = [
  'The user has turned OFF post-development compilation and testing for this profile (Settings → Agent files → Global Agent → Compile & test after development).',
  'After writing or modifying code, do not run project builds, compilation, or tests to verify the change — including commands such as pnpm/npm/yarn build, pnpm/npm/yarn test, tsc, mvn, gradle, cargo build/test, go build/test, pytest, jest — and do not start watchers, linters, or test runners for that purpose.',
  'Finish development work by summarizing what was changed and explicitly noting that it was not compiled or tested.',
  'This policy yields only to an explicit instruction in the user’s current request to build, compile, or test.',
].join('\n')

// ── 配置存储（$DSH_HOME/storages/dsh-agent-files/agents.json）──────────────

function storageDir() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'storages', 'dsh-agent-files')
}

function storageFile() {
  return path.join(storageDir(), 'agents.json')
}

/** 启动诊断日志（$DSH_HOME/storages/dsh-agent-files/boot.log），尽力而为。 */
function bootLog(line) {
  try {
    mkdirSync(storageDir(), { recursive: true })
    const file = path.join(storageDir(), 'boot.log')
    fsp.appendFile(file, new Date().toISOString() + ' ' + line + '\n', 'utf8').catch(() => {})
  } catch (err) { /* 诊断日志失败不影响插件 */ }
}

/** Host 是唯一写入方：内存快照是权威数据（上下文提供器要求同步读取）。 */
function emptyGlobal() {
  return { text: '', files: [], compileTestAfterDev: false }
}

function emptyConfigs() {
  return { entries: [], global: emptyGlobal() }
}

let cachedConfigs = emptyConfigs()
let loadedPromise = null

function normalizeEntry(input) {
  const raw = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {}
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : ''
  const filePath = typeof raw.filePath === 'string' ? raw.filePath.trim().slice(0, 1024) : ''
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 64) : ''
  const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 500) : ''
  return { id, name, filePath, description }
}

/** 只保留文件名本身（丢弃客户端可能带上的目录部分），避免把路径当显示名保存。 */
function sanitizeGlobalFileName(input) {
  const raw = typeof input === 'string' ? input.trim() : ''
  if (!raw) return ''
  const parts = raw.split(/[\\/]+/).filter(Boolean)
  const name = parts.length > 0 ? parts[parts.length - 1] : raw
  return name.trim().slice(0, MAX_GLOBAL_NAME_CHARS)
}

function normalizeGlobalFile(input) {
  const raw = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {}
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : ''
  const name = sanitizeGlobalFileName(raw.name)
  const content = typeof raw.content === 'string' ? raw.content.slice(0, MAX_GLOBAL_FILE_CHARS) : ''
  const uploadedAt = Number.isFinite(raw.uploadedAt) ? raw.uploadedAt : 0
  return { id, name, content, uploadedAt }
}

function normalizeGlobal(input) {
  const raw = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {}
  const text = typeof raw.text === 'string' && raw.text.trim() !== ''
    ? raw.text.slice(0, MAX_GLOBAL_TEXT_CHARS)
    : ''
  const files = []
  const seen = new Set()
  if (Array.isArray(raw.files)) {
    for (const item of raw.files) {
      const file = normalizeGlobalFile(item)
      if (!file.id || !file.name || file.content.trim() === '' || seen.has(file.id)) continue
      if (files.length >= MAX_GLOBAL_FILES) break
      seen.add(file.id)
      files.push(file)
    }
  }
  return {
    text,
    files,
    // 沿用原 dsh-compile-test-switch 的默认值：默认关闭（不编译测试）。
    compileTestAfterDev: raw.compileTestAfterDev === true,
  }
}

function globalContentChars(global) {
  let total = typeof global.text === 'string' ? global.text.length : 0
  for (const file of global.files) total += typeof file.content === 'string' ? file.content.length : 0
  return total
}

function createGlobalFileId() {
  return 'g-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
}

async function loadConfigsFromDisk() {
  try {
    const text = await fsp.readFile(storageFile(), 'utf8')
    const parsed = JSON.parse(text)
    const list = parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.entries)
      ? parsed.entries
      : []
    const entries = []
    const seen = new Set()
    for (const item of list) {
      const entry = normalizeEntry(item)
      if (!entry.id || !entry.filePath || seen.has(entry.id)) continue
      seen.add(entry.id)
      entries.push(entry)
    }
    return {
      entries,
      global: normalizeGlobal(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed.global : undefined),
    }
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'FS_NOT_FOUND')) return emptyConfigs()
    bootLog('load failed: ' + describeFsError(err))
    console.error('[dsh-agent-files] 读取 agent 文件配置失败', describeFsError(err))
    return emptyConfigs()
  }
}

function ensureLoaded() {
  if (loadedPromise === null) {
    loadedPromise = loadConfigsFromDisk()
      .then((configs) => { cachedConfigs = configs })
      .catch((err) => {
        console.error('[dsh-agent-files] 初始化 agent 文件配置失败', describeFsError(err))
        cachedConfigs = emptyConfigs()
      })
  }
  return loadedPromise.then(() => cachedConfigs)
}

async function persistConfigs(configs) {
  const previous = cachedConfigs
  cachedConfigs = configs
  try {
    await fsp.mkdir(storageDir(), { recursive: true })
    const file = storageFile()
    const tmp = file + '.tmp'
    await fsp.writeFile(tmp, JSON.stringify(configs, null, 2), 'utf8')
    await fsp.rename(tmp, file)
  } catch (err) {
    cachedConfigs = previous // 写盘失败：内存回滚，与磁盘保持一致
    console.error('[dsh-agent-files] 保存 agent 文件配置失败', describeFsError(err))
    throw err
  }
}

/**
 * 串行化所有配置写入：设置页可能同时保存条目、编写内容、上传文件或切换开关，
 * 若并发读改写 cachedConfigs 会互相覆盖。失败的写入不让队列中断。
 */
let configMutationChain = Promise.resolve()

function withConfigMutation(task) {
  const run = configMutationChain.catch(() => {}).then(task)
  configMutationChain = run.catch(() => {})
  return run
}

// ── 文件读取、状态探测与对外视图 ───────────────────────────────────────────

/** 把文件系统错误整理成一行可读文本。 */
function describeFsError(err) {
  if (err === null || err === undefined) return '未知错误'
  if (typeof err !== 'object') return String(err)
  const code = typeof err.code === 'string' ? err.code : ''
  const message = typeof err.message === 'string' ? err.message : ''
  const labels = {
    ENOENT: '文件不存在',
    EACCES: '没有读取权限',
    EPERM: '没有读取权限',
    EISDIR: '这是一个目录，不是文件',
    ENOTDIR: '路径不合法',
    ENAMETOOLONG: '路径过长',
  }
  if (labels[code] !== undefined) return code + '（' + labels[code] + '）'
  if (code !== '') return code + '（' + (message || '读取失败') + '）'
  return message || '读取失败'
}

/** 展开开头的 ~，并规范化为绝对路径；相对路径返回错误（避免依赖宿主 cwd）。 */
function resolveUserPath(input) {
  const raw = typeof input === 'string' ? input.trim() : ''
  if (!raw) return { error: '请填写文件绝对路径' }
  let expanded = raw
  if (expanded === '~') expanded = os.homedir()
  else if (expanded.startsWith('~/') || expanded.startsWith('~\\')) expanded = path.join(os.homedir(), expanded.slice(2))
  if (!path.isAbsolute(expanded)) {
    return { error: '请填写绝对路径，例如 D:\\notes\\agent.md 或 ~/notes/agent.md' }
  }
  return { filePath: path.normalize(expanded) }
}

/** 同步探测文件状态（大小 / 修改时间 / 是否可读）。 */
function inspectFile(filePath) {
  try {
    const stat = statSync(filePath)
    if (!stat.isFile()) return { exists: false, error: 'EISDIR（这是一个目录，不是文件）' }
    return { exists: true, size: stat.size, mtime: stat.mtimeMs }
  } catch (err) {
    return { exists: false, error: describeFsError(err) }
  }
}

/**
 * 条目文本缓存：key = 绝对路径。
 * 上下文提供器是同步函数，因此这里用同步读取；只要 mtime/size 未变就直接命中缓存，
 * 文件被编辑后下一次装配自动读到新内容（无需重启或手动刷新）。
 */
const textCache = new Map()

function readEntryText(filePath) {
  const stat = inspectFile(filePath)
  if (stat.exists !== true) return { ok: false, error: stat.error }
  const cached = textCache.get(filePath)
  if (cached !== undefined && cached.mtimeMs === stat.mtime && cached.size === stat.size) {
    return cached
  }
  let raw
  try {
    raw = readFileSync(filePath, 'utf8')
  } catch (err) {
    textCache.delete(filePath)
    return { ok: false, error: describeFsError(err) }
  }
  const truncated = raw.length > MAX_FILE_CHARS
  const value = {
    ok: true,
    mtimeMs: stat.mtime,
    size: stat.size,
    chars: raw.length,
    text: truncated ? raw.slice(0, MAX_FILE_CHARS) : raw,
    truncated,
  }
  if (textCache.size >= TEXT_CACHE_LIMIT && !textCache.has(filePath)) {
    const oldest = textCache.keys().next()
    if (!oldest.done) textCache.delete(oldest.value)
  }
  textCache.set(filePath, value)
  return value
}

/** 对外视图：名称 / 路径 / 说明 + 实时文件状态。 */
function publicView(entry) {
  const stat = inspectFile(entry.filePath)
  return {
    id: entry.id,
    name: entry.name,
    filePath: entry.filePath,
    description: entry.description,
    exists: stat.exists === true,
    size: stat.exists === true ? stat.size : null,
    mtime: stat.exists === true ? stat.mtime : null,
    // 注入上限按字符计，这里用字节数做一个保守提示（英文 1 字节/字符，中文 3 字节/字符）。
    overflow: stat.exists === true && stat.size !== null && stat.size > SIZE_WARN_BYTES,
    error: stat.exists === true ? null : stat.error,
  }
}

function publicGlobalFileView(file) {
  return {
    id: file.id,
    name: file.name,
    chars: file.content.length,
    size: Buffer.byteLength(file.content, 'utf8'),
    uploadedAt: file.uploadedAt,
  }
}

/** 全局 Agent 设置页视图：包含编写文本与上传文件的完整内容，便于编辑和预览。 */
function publicGlobalView(global) {
  const text = typeof global.text === 'string' ? global.text : ''
  const files = Array.isArray(global.files) ? global.files : []
  return {
    text,
    textChars: text.length,
    files: files.map((file) => ({
      ...publicGlobalFileView(file),
      content: file.content,
    })),
    compileTestAfterDev: global.compileTestAfterDev === true,
    active: text.length > 0 || files.length > 0,
    totalChars: globalContentChars(global),
    limits: {
      maxTextChars: MAX_GLOBAL_TEXT_CHARS,
      maxFileChars: MAX_GLOBAL_FILE_CHARS,
      maxFiles: MAX_GLOBAL_FILES,
      maxTotalChars: MAX_GLOBAL_TOTAL_CHARS,
    },
  }
}

/** 输入栏只需要计数，不需要把全局全文传给浏览器。 */
function globalSummary(global) {
  const text = typeof global.text === 'string' ? global.text : ''
  const files = Array.isArray(global.files) ? global.files : []
  return {
    active: text.length > 0 || files.length > 0,
    textChars: text.length,
    fileCount: files.length,
    compileTestAfterDev: global.compileTestAfterDev === true,
  }
}

// ── 会话级选择 ─────────────────────────────────────────────────────────────

const sessionSelection = new Map() // sessionId -> Set<entryId>

function selectionResult(entries, sessionId) {
  const entryIds = resolveSelectedIds(entries, sessionId, sessionSelection)
  return { entryIds, names: entries.filter((entry) => entryIds.includes(entry.id)).map((entry) => entry.name) }
}

// ── 运行时上下文注入 ───────────────────────────────────────────────────────

const NO_SELECTION_HINT = 'Agent 指令文件：当前会话未选择任何 agent 文件（用户可在输入栏「Agent 文件」按钮勾选，或在 设置 → Agent 文件 中配置全局 Agent 内容，全局内容会对所有会话自动生效）。'

/** 添加一个带开始/结束标记的上下文区块，并扣减本次装配的合计字符预算。 */
function pushContextBlock(blocks, state, title, text, options) {
  const header = '=== ' + title + ' 开始 ==='
  const footer = '=== ' + title + ' 结束 ==='
  if (state.budget <= 0) {
    blocks.push(header + '\n…（已达到本次注入的合计上限，此内容省略）\n' + footer)
    return
  }
  let body = typeof text === 'string' ? text : ''
  let notes = ''
  if (body.length > state.budget) {
    body = body.slice(0, state.budget)
    state.budget = 0
    notes += '\n…（已达到本次注入的合计上限，其余内容省略）'
  } else {
    state.budget -= body.length
  }
  if (options !== undefined && options.truncated === true) {
    notes += '\n…（文件共 ' + options.totalChars + ' 字符，单文件注入上限 ' + MAX_FILE_CHARS + ' 字符，其余内容省略）'
  }
  blocks.push(header + '\n' + body + notes + '\n' + footer)
}

/**
 * 把全局 Agent 内容（所有会话自动生效）与当前会话选中文件装配成运行时上下文。
 * 全局内容排在前，优先占用注入上限；有配置但完全没有可注入内容时给模型一句提示。
 */
function buildContextText(assemble) {
  const configs = cachedConfigs
  const entries = Array.isArray(configs.entries) ? configs.entries : []
  const global = configs.global || emptyGlobal()
  const globalText = typeof global.text === 'string' ? global.text : ''
  const globalFiles = Array.isArray(global.files)
    ? global.files.filter((file) => typeof file.content === 'string' && file.content.trim() !== '')
    : []
  const hasGlobal = globalText !== '' || globalFiles.length > 0

  const agent = assemble && assemble.agent
  const sessionId = agent && typeof agent.id === 'string' ? agent.id : undefined
  const selectedIds = entries.length > 0 ? resolveSelectedIds(entries, sessionId, sessionSelection) : []
  if (!hasGlobal && selectedIds.length === 0) {
    if (entries.length === 0) return ''
    return NO_SELECTION_HINT
  }

  const scopeNotes = []
  if (hasGlobal) scopeNotes.push('全局 Agent 内容对所有会话自动生效')
  if (selectedIds.length > 0) scopeNotes.push('输入栏选定的 agent 文件仅对当前会话生效')
  const intro = [
    'Agent 指令文件（' + scopeNotes.join('；') + '）：',
    '以下是这些内容的完整文本（如有截断会在对应区块注明），请把它们视为本次会话的附加指令并遵循；若与其它指令冲突，以用户在对话中的最新要求为准。',
  ].join('\n')

  const blocks = []
  const state = { budget: MAX_TOTAL_CHARS }
  if (globalText !== '') {
    pushContextBlock(blocks, state, '全局 Agent 编写内容（所有会话自动生效）', globalText)
  }
  for (const file of globalFiles) {
    pushContextBlock(
      blocks,
      state,
      '全局 Agent 上传文件：' + file.name + '（所有会话自动生效）',
      file.content,
    )
  }

  const selected = entries.filter((entry) => selectedIds.includes(entry.id))
  for (const entry of selected) {
    const title = 'agent 文件：' + entry.name + '（' + entry.filePath + '，仅当前会话）'
    const got = readEntryText(entry.filePath)
    if (got.ok !== true) {
      blocks.push('=== ' + title + ' 开始 ===\n[读取失败：' + got.error + ']\n=== ' + title + ' 结束 ===')
      continue
    }
    pushContextBlock(blocks, state, title, got.text, { truncated: got.truncated === true, totalChars: got.chars })
  }

  return [intro, ...blocks].join('\n\n')
}

// ── 文件浏览器（原生文件夹选择 + 应用内逐层浏览）──────────────────────────

/** 应用内文件浏览器的插件上下文（pickFolder 需要访问 directoryPickerController）。 */
let hostContext = null

/** 从盘符/根到当前目录的可点击面包屑。 */
function crumbsOf(dir) {
  const parsed = path.parse(dir)
  const crumbs = []
  if (parsed.root) {
    crumbs.push({ name: (parsed.root.replace(/[\\/]+$/, '') || parsed.root), path: parsed.root })
  }
  const rest = dir.slice(parsed.root.length)
  let acc = parsed.root
  for (const segment of rest.split(/[\\/]+/)) {
    if (!segment) continue
    acc = path.join(acc, segment)
    crumbs.push({ name: segment, path: acc })
  }
  return crumbs
}

/** 解析条目类型；符号链接按目标判断，坏链接忽略。 */
function direntKind(dirPath, dirent) {
  if (dirent.isDirectory()) return 'dir'
  if (dirent.isFile()) return 'file'
  if (dirent.isSymbolicLink()) {
    try {
      const stat = statSync(path.join(dirPath, dirent.name))
      if (stat.isDirectory()) return 'dir'
      if (stat.isFile()) return 'file'
    } catch (err) { return null }
  }
  return null
}

/**
 * 列出单层目录（文件夹优先），供设置页的应用内文件浏览器选择 agent 文件。
 * 只允许绝对路径（支持 ~），不接受相对路径。
 */
async function listDirectory(args) {
  const raw = args && typeof args.dirPath === 'string' ? args.dirPath.trim() : ''
  const resolved = raw ? resolveUserPath(raw) : { filePath: os.homedir() }
  if (resolved.error !== undefined) return { ok: false, error: resolved.error }
  const dirPath = resolved.filePath
  try {
    const stat = await fsp.stat(dirPath)
    if (!stat.isDirectory()) return { ok: false, error: '不是文件夹：' + dirPath }
  } catch (err) {
    return { ok: false, error: '无法打开文件夹：' + describeFsError(err) }
  }
  let dirents
  try {
    dirents = await fsp.readdir(dirPath, { withFileTypes: true })
  } catch (err) {
    return { ok: false, error: '无法读取文件夹：' + describeFsError(err) }
  }
  const dirs = []
  const files = []
  let truncated = false
  for (const dirent of dirents) {
    const kind = direntKind(dirPath, dirent)
    if (kind === null) continue
    if (dirs.length + files.length >= MAX_DIR_ENTRIES) { truncated = true; break }
    const full = path.join(dirPath, dirent.name)
    if (kind === 'dir') {
      dirs.push({ name: dirent.name, path: full, hidden: dirent.name.startsWith('.') })
      continue
    }
    const info = inspectFile(full)
    files.push({
      name: dirent.name,
      path: full,
      hidden: dirent.name.startsWith('.'),
      size: info.exists === true ? info.size : null,
      mtime: info.exists === true ? info.mtime : null,
    })
  }
  const byName = (a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true })
  dirs.sort(byName)
  files.sort(byName)
  const parsed = path.parse(dirPath)
  return {
    ok: true,
    path: dirPath,
    parent: dirPath === parsed.root ? null : path.dirname(dirPath),
    home: os.homedir(),
    crumbs: crumbsOf(dirPath),
    dirs,
    files,
    truncated,
    warning: files.some((file) => file.size !== null && file.size > SIZE_WARN_BYTES) ? 'large' : null,
  }
}

/** 把任意路径收敛到一个已存在的目录：本身是目录就用它，是文件取父目录，否则回退 home。 */
function existingDirectoryOf(rawPath) {
  const raw = typeof rawPath === 'string' ? rawPath.trim() : ''
  if (!raw) return os.homedir()
  const resolved = resolveUserPath(raw)
  if (resolved.error !== undefined) return os.homedir()
  let candidate = resolved.filePath
  for (let depth = 0; depth < 3; depth += 1) {
    try {
      if (statSync(candidate).isDirectory()) return candidate
    } catch (err) { /* 继续向父目录回退 */ }
    candidate = path.dirname(candidate)
  }
  return os.homedir()
}

/**
 * 打开系统文件夹选择器（directoryPickerController 的 native 能力），
 * 让用户用「打开文件夹」的方式定位要选的文件所在目录。
 * 取消返回 { ok:true, dirPath:null }；选择器不可用时回退到应用内浏览（unavailable:true）。
 */
async function pickFolder(args) {
  const fallbackPath = existingDirectoryOf(args && args.startPath)
  const controller = hostContext !== null ? hostContext.get('directoryPickerController') : undefined
  if (controller === undefined || typeof controller.pick !== 'function') {
    return { ok: true, dirPath: fallbackPath, unavailable: true }
  }
  const abort = new AbortController()
  try {
    const picked = await controller.pick(abort.signal)
    if (typeof picked !== 'string' || !picked) return { ok: true, dirPath: null, cancelled: true }
    return { ok: true, dirPath: path.normalize(picked) }
  } catch (err) {
    return { ok: true, dirPath: fallbackPath, unavailable: true, error: describeFsError(err) }
  }
}

// ── Typert 服务方法（Client 经网关调用）───────────────────────────────────

async function listEntries() {
  const configs = await ensureLoaded()
  return { ok: true, entries: configs.entries.map(publicView) }
}

async function getSelection(args) {
  const configs = await ensureLoaded()
  const sessionId = args && typeof args.sessionId === 'string' ? args.sessionId : undefined
  return {
    ok: true,
    ...selectionResult(configs.entries, sessionId),
    global: globalSummary(configs.global),
    entries: configs.entries.map(publicView),
  }
}

async function selectEntries(args) {
  const configs = await ensureLoaded()
  const sessionId = args && typeof args.sessionId === 'string' ? args.sessionId : undefined
  if (!args || !Array.isArray(args.entryIds)) return { ok: false, error: '缺少条目 ID 数组（entryIds）' }
  const replaced = replaceSelectedIds(configs.entries, sessionId, args.entryIds, sessionSelection)
  if (replaced.ok !== true) return replaced
  return { ok: true, ...selectionResult(configs.entries, sessionId) }
}

async function saveEntry(args) {
  const input = args && typeof args.entry === 'object' && !Array.isArray(args.entry) ? args.entry : null
  if (input === null) return { ok: false, error: '缺少 agent 文件配置' }
  const next = normalizeEntry(input)
  const resolved = resolveUserPath(next.filePath)
  if (resolved.error !== undefined) return { ok: false, error: resolved.error }
  next.filePath = resolved.filePath
  if (!next.name) next.name = path.basename(next.filePath)
  if (!next.name) return { ok: false, error: '显示名称不能为空' }
  return withConfigMutation(async () => {
    const configs = await ensureLoaded()
    const existing = next.id ? configs.entries.find((entry) => entry.id === next.id) : undefined
    if (next.id && existing === undefined) return { ok: false, error: 'agent 文件不存在：' + next.id }
    const duplicate = configs.entries.find((entry) => entry.filePath === next.filePath && entry.id !== next.id)
    if (duplicate !== undefined) {
      return { ok: false, error: '该路径已被「' + duplicate.name + '」使用，请直接编辑那一条' }
    }
    if (next.id === '' && configs.entries.length >= MAX_ENTRIES) {
      return { ok: false, error: '最多只能配置 ' + MAX_ENTRIES + ' 个 agent 文件' }
    }
    if (next.id === '') {
      next.id = 'f-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
    }

    const list = configs.entries.filter((entry) => entry.id !== next.id)
    list.push(next)
    try {
      await persistConfigs({ ...configs, entries: list })
    } catch (err) {
      return { ok: false, error: '保存失败：' + describeFsError(err) }
    }
    return { ok: true, entry: publicView(next) }
  })
}

async function deleteEntry(args) {
  const entryId = args && typeof args.entryId === 'string' ? args.entryId : ''
  return withConfigMutation(async () => {
    const configs = await ensureLoaded()
    const target = configs.entries.find((entry) => entry.id === entryId)
    const list = configs.entries.filter((entry) => entry.id !== entryId)
    if (list.length === configs.entries.length) return { ok: false, error: 'agent 文件不存在：' + entryId }
    try {
      await persistConfigs({ ...configs, entries: list })
    } catch (err) {
      return { ok: false, error: '删除失败：' + describeFsError(err) }
    }
    removeSelectedId(entryId, sessionSelection)
    if (target !== undefined) textCache.delete(target.filePath)
    return { ok: true }
  })
}

/** 探测一个路径（保存草稿时先看文件是否存在、多大）。 */
async function inspectPath(args) {
  const raw = args && typeof args.filePath === 'string' ? args.filePath : ''
  const resolved = resolveUserPath(raw)
  if (resolved.error !== undefined) return { ok: false, error: resolved.error }
  const stat = inspectFile(resolved.filePath)
  return {
    ok: true,
    filePath: resolved.filePath,
    exists: stat.exists === true,
    size: stat.exists === true ? stat.size : null,
    mtime: stat.exists === true ? stat.mtime : null,
    error: stat.exists === true ? null : stat.error,
  }
}

/** 预览条目内容（设置页「预览」，最多返回 8000 字符）。 */
async function readEntry(args) {
  const entryId = args && typeof args.entryId === 'string' ? args.entryId : ''
  const configs = await ensureLoaded()
  const entry = configs.entries.find((candidate) => candidate.id === entryId)
  if (entry === undefined) return { ok: false, error: 'agent 文件不存在：' + entryId }
  const got = readEntryText(entry.filePath)
  if (got.ok !== true) return { ok: false, error: got.error, filePath: entry.filePath }
  const limit = 8000
  return {
    ok: true,
    name: entry.name,
    filePath: entry.filePath,
    chars: got.chars,
    size: got.size,
    truncated: got.chars > limit,
    text: got.chars > limit ? got.text.slice(0, limit) : got.text,
  }
}

/** 读取全局 Agent 设置（编写文本、上传文件与编译测试开关的完整视图）。 */
async function getGlobal() {
  const configs = await ensureLoaded()
  return { ok: true, global: publicGlobalView(configs.global) }
}

/** 保存「编写」形式的全局 Agent 内容；空字符串表示清除编写内容。 */
async function saveGlobalText(args) {
  if (!args || typeof args.text !== 'string') {
    return { ok: false, error: '缺少全局 Agent 编写内容（text）' }
  }
  if (args.text.length > MAX_GLOBAL_TEXT_CHARS) {
    return {
      ok: false,
      error: '全局 Agent 编写内容超过上限：最多 ' + MAX_GLOBAL_TEXT_CHARS + ' 字符（当前 ' + args.text.length + ' 字符）',
    }
  }
  const text = args.text.trim() === '' ? '' : args.text
  return withConfigMutation(async () => {
    const configs = await ensureLoaded()
    const nextGlobal = { ...configs.global, text }
    if (globalContentChars(nextGlobal) > MAX_GLOBAL_TOTAL_CHARS) {
      return {
        ok: false,
        error: '全局 Agent 内容合计不能超过 ' + MAX_GLOBAL_TOTAL_CHARS + ' 字符（当前已有 ' +
          globalContentChars(configs.global) + ' 字符）',
      }
    }
    try {
      await persistConfigs({ ...configs, global: nextGlobal })
    } catch (err) {
      return { ok: false, error: '保存失败：' + describeFsError(err) }
    }
    return { ok: true, global: publicGlobalView(nextGlobal) }
  })
}

/** 上传一个纯文本文件作为全局 Agent 内容：文本副本保存到 agents.json，不依赖原文件。 */
async function uploadGlobalFile(args) {
  if (!args || typeof args.name !== 'string' || typeof args.content !== 'string') {
    return { ok: false, error: '缺少上传文件（name / content）' }
  }
  const name = sanitizeGlobalFileName(args.name)
  if (!name) return { ok: false, error: '文件名不能为空' }
  if (args.content.trim() === '') return { ok: false, error: '文件「' + name + '」是空的，无法上传' }
  if (args.content.includes('\u0000')) {
    return { ok: false, error: '文件「' + name + '」看起来不是纯文本，无法上传' }
  }
  if (args.content.length > MAX_GLOBAL_FILE_CHARS) {
    return {
      ok: false,
      error: '文件「' + name + '」超过 ' + MAX_GLOBAL_FILE_CHARS + ' 字符上限（当前 ' + args.content.length + ' 字符）',
    }
  }
  return withConfigMutation(async () => {
    const configs = await ensureLoaded()
    if (configs.global.files.length >= MAX_GLOBAL_FILES) {
      return { ok: false, error: '最多只能上传 ' + MAX_GLOBAL_FILES + ' 个全局 Agent 文件' }
    }
    const file = {
      id: createGlobalFileId(),
      name,
      content: args.content,
      uploadedAt: Date.now(),
    }
    const nextGlobal = { ...configs.global, files: [...configs.global.files, file] }
    if (globalContentChars(nextGlobal) > MAX_GLOBAL_TOTAL_CHARS) {
      return {
        ok: false,
        error: '全局 Agent 内容合计不能超过 ' + MAX_GLOBAL_TOTAL_CHARS + ' 字符（当前已有 ' +
          globalContentChars(configs.global) + ' 字符，文件「' + name + '」为 ' + file.content.length + ' 字符）',
      }
    }
    try {
      await persistConfigs({ ...configs, global: nextGlobal })
    } catch (err) {
      return { ok: false, error: '上传失败：' + describeFsError(err) }
    }
    return { ok: true, file: publicGlobalFileView(file), global: publicGlobalView(nextGlobal) }
  })
}

/** 删除一个上传的全局 Agent 文件。 */
async function removeGlobalFile(args) {
  const fileId = args && typeof args.fileId === 'string' ? args.fileId : ''
  return withConfigMutation(async () => {
    const configs = await ensureLoaded()
    const target = configs.global.files.find((file) => file.id === fileId)
    if (target === undefined) return { ok: false, error: '上传文件不存在：' + fileId }
    const nextGlobal = { ...configs.global, files: configs.global.files.filter((file) => file.id !== fileId) }
    try {
      await persistConfigs({ ...configs, global: nextGlobal })
    } catch (err) {
      return { ok: false, error: '删除失败：' + describeFsError(err) }
    }
    return { ok: true, global: publicGlobalView(nextGlobal) }
  })
}

/** 切换「开发完成后编译测试」；默认关闭，与原 dsh-compile-test-switch 一致。 */
async function setCompileTestAfterDev(args) {
  if (!args || typeof args.enabled !== 'boolean') {
    return { ok: false, error: '缺少开关状态（enabled: boolean）' }
  }
  return withConfigMutation(async () => {
    const configs = await ensureLoaded()
    const nextGlobal = { ...configs.global, compileTestAfterDev: args.enabled }
    try {
      await persistConfigs({ ...configs, global: nextGlobal })
    } catch (err) {
      return { ok: false, error: '保存失败：' + describeFsError(err) }
    }
    return { ok: true, compileTestAfterDev: nextGlobal.compileTestAfterDev, global: publicGlobalView(nextGlobal) }
  })
}

const service = {
  listEntries,
  getSelection,
  selectEntries,
  saveEntry,
  deleteEntry,
  inspectPath,
  readEntry,
  listDirectory,
  pickFolder,
  getGlobal,
  saveGlobalText,
  uploadGlobalFile,
  removeGlobalFile,
  setCompileTestAfterDev,
}

// ── 插件主体 ───────────────────────────────────────────────────────────────

export function apply(ctx) {
  hostContext = ctx
  bootLog('apply start; storage file: ' + storageFile())
  ensureLoaded() // 启动即加载（上下文提供器同步读取内存快照）
  ensureLoaded()
    .then((configs) => bootLog(
      'entries loaded: ' + configs.entries.length +
      '; global text chars: ' + configs.global.text.length +
      '; global files: ' + configs.global.files.length +
      '; compileTestAfterDev: ' + configs.global.compileTestAfterDev,
    ))
    .catch(() => {})

  // 动态上下文：走 systemPrompt.context（对话尾部的运行时上下文快照），
  // 不写入系统提示词前缀 —— 勾选/取消文件不会让前缀缓存失效。
  try {
    const systemPrompt = ctx.systemPrompt !== undefined ? ctx.systemPrompt : ctx.get('systemPrompt')
    if (systemPrompt !== undefined && typeof systemPrompt.context === 'function') {
      systemPrompt.context({
        name: 'dsh-agent-files-context',
        order: CONTEXT_ORDER,
        text: (assemble) => buildContextText(assemble),
      })
      bootLog('systemPrompt context registered')

      // 内置「开发完成后编译测试」开关：与原 dsh-compile-test-switch 相同的
      // systemPrompt.section 机制，每次装配实时读取内存快照，切换后立即生效。
      if (typeof systemPrompt.section === 'function') {
        let sectionOrder = 100
        try {
          const resolved = typeof systemPrompt.getSectionOrder === 'function'
            ? systemPrompt.getSectionOrder('TOOL_BASH')
            : undefined
          if (Number.isFinite(resolved)) sectionOrder = resolved
        } catch (err) {
          bootLog('getSectionOrder(TOOL_BASH) failed: ' + describeFsError(err))
        }
        systemPrompt.section({
          name: 'dsh-agent-files-compile-test-policy',
          order: sectionOrder,
          text: () => (cachedConfigs.global.compileTestAfterDev === true ? '' : SKIP_COMPILE_TEST_SECTION),
        })
        bootLog('systemPrompt compile-test section registered (order ' + sectionOrder + ')')
      } else {
        bootLog('systemPrompt section MISSING: compile-test switch will not apply')
      }
    } else {
      bootLog('systemPrompt context MISSING: systemPrompt service unavailable')
      console.error('[dsh-agent-files] systemPrompt 服务不可用，agent 文件不会被注入')
    }
  } catch (err) {
    bootLog('systemPrompt context FAILED: ' + describeFsError(err))
    console.error('[dsh-agent-files] systemPrompt context failed', err)
  }

  // 会话销毁时清理该会话的选中集合
  ctx.on('agent/disposed', (payload) => {
    const agent = payload && payload.agent
    if (agent && typeof agent.id === 'string') sessionSelection.delete(agent.id)
  })

  // Typert 服务提供（网关经 ./typert 清单暴露给客户端）
  try {
    // service 是模块级单例；DSH 重新加载/重装插件时会在同一模块实例上再次 apply，
    // 已定义过的不可配置属性不能重复定义，否则整个 provide 会失败。
    if (!Object.hasOwn(service, 'typertRemote')) {
      Object.defineProperty(service, 'typertRemote', {
        configurable: false,
        enumerable: false,
        writable: false,
        value: { service, serviceKey: 'agentFiles', namespace: 'agentFiles' },
      })
    }
    ctx.provide('agentFiles', service)
    bootLog('service agentFiles provided (' + Object.keys(service).length + ' methods: ' + Object.keys(service).join(',') + ')')
  } catch (err) {
    bootLog('provide agentFiles FAILED: ' + describeFsError(err))
    console.error('[dsh-agent-files] provide agentFiles failed', err)
  }

  ctx.on('dispose', () => {
    hostContext = null
    sessionSelection.clear()
    textCache.clear()
  })

  bootLog('apply complete')
  console.log('[dsh-agent-files] host mounted, entries =', cachedConfigs.entries.length,
    'global files =', cachedConfigs.global.files.length,
    'compileTestAfterDev =', cachedConfigs.global.compileTestAfterDev)
}
