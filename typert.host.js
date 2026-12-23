/**
 * dsh-agent-files Typert 清单（Host 侧）。
 *
 * 由 @deepseek-ai/dsh-typert-loader 解析 exports["./typert"] 后自动注册，
 * 并逐字段强校验（见 dsh-typert-loader 的 validateTypertManifest）：
 *  - package 必须等于 package.json 的 name；
 *  - face 必须严格为 "host"；
 *  - codec 必须是 strict 且提供 create() factory（网关 decode 时调用
 *    codec.create().parse(value)）。这里手写 create() 返回带 parse 的对象，
 *    避免为两个宽松对象 schema 引入 zod 依赖；
 *  - TYPERT.model 必须存在（services/events/objects 至少是空数组），
 *    缺失会导致整个 typert-loader 行激活失败、所有插件的 RPC 路由不可用。
 */

const argsCodec = {
  mode: 'strict',
  typeSymbol: 'dsh-agent-files#Args',
  create: () => ({
    parse(value) {
      if (value === undefined || value === null) return {}
      if (typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('dsh-agent-files: 调用参数必须是 JSON 对象')
      }
      return value
    },
  }),
}

const resultCodec = {
  mode: 'strict',
  typeSymbol: 'dsh-agent-files#Result',
  create: () => ({
    parse(value) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('dsh-agent-files: 返回值必须是 JSON 对象')
      }
      return value
    },
  }),
}

const invocation = (method) => ({
  id: 'agentFiles/' + method,
  service: 'agentFiles',
  namespace: 'agentFiles',
  method,
  invocation: { kind: 'direct' },
  parameters: [
    { name: 'args', wire: 'args', source: 'json', codec: argsCodec },
  ],
  result: resultCodec,
})

const member = (name, signature, summary, jsDoc) => ({
  kind: 'method',
  name,
  signature,
  summary,
  jsDoc,
})

export const TYPERT = {
  package: 'dsh-agent-files', // 必须 == package.json 的 name
  face: 'host',               // 必须严格 "host"
  schemas: [],
  invocations: [
    invocation('listEntries'),
    invocation('getSelection'),
    invocation('selectEntries'),
    invocation('saveEntry'),
    invocation('deleteEntry'),
    invocation('inspectPath'),
    invocation('readEntry'),
    invocation('listDirectory'),
    invocation('pickFolder'),
    invocation('getGlobal'),
    invocation('saveGlobalText'),
    invocation('uploadGlobalFile'),
    invocation('removeGlobalFile'),
    invocation('setCompileTestAfterDev'),
  ],
  model: {
    services: [
      {
        description: 'dsh-agent-files agent 文件服务 (ctx.agentFiles)：条目 CRUD、全局 Agent 编写/上传/开关、路径探测、内容预览与会话级选择。Agent file service (ctx.agentFiles): entry CRUD, global-agent text/files/switch, path probing, content preview and per-session selection.',
        summary: 'dsh-agent-files agent 文件服务 (dsh-agent-files agent file service)。',
        tags: [],
        jsDoc: '/** dsh-agent-files agent 文件服务 (ctx.agentFiles)。dsh-agent-files agent file service (ctx.agentFiles). */',
        key: 'agentFiles',
        exportName: 'AgentFilesService',
        members: [
          member(
            'listEntries',
            'listEntries(): Promise<object>',
            '列出全部已配置的 agent 文件条目及其实时文件状态。List every configured agent file with live file status.',
            '/**\n * 列出全部条目（含 exists/size/mtime/error 实时状态）。\n * @returns { ok:true, entries } 或 { ok:false, error }\n */',
          ),
          member(
            'getSelection',
            'getSelection(args: object): Promise<object>',
            '读取某会话已选条目 ID 集合与全部条目。Read a session\'s selected entry IDs and all entries.',
            '/**\n * @param args - { sessionId }\n * @returns { ok:true, entryIds, names, entries } 或 { ok:false, error }\n */',
          ),
          member(
            'selectEntries',
            'selectEntries(args: object): Promise<object>',
            '原子替换某会话的已选条目集合（支持空数组取消全部选择）。Replace a session\'s selected entry set.',
            '/**\n * @param args - { sessionId, entryIds: string[] }\n * @returns { ok:true, entryIds, names } 或 { ok:false, error }\n */',
          ),
          member(
            'saveEntry',
            'saveEntry(args: object): Promise<object>',
            '新增或更新条目（路径必须绝对；相对路径与重复路径被拒绝）。Create or update an entry.',
            '/**\n * @param args - { entry: { id?, name?, filePath, description? } }\n * @returns { ok:true, entry } 或 { ok:false, error }\n */',
          ),
          member(
            'deleteEntry',
            'deleteEntry(args: object): Promise<object>',
            '删除条目并把它从所有会话的选择中移除。Delete an entry and drop it from every session selection.',
            '/**\n * @param args - { entryId }\n * @returns { ok:true } 或 { ok:false, error }\n */',
          ),
          member(
            'inspectPath',
            'inspectPath(args: object): Promise<object>',
            '探测一个路径是否存在、是否可读及其大小/修改时间。Probe a path for existence, readability, size and mtime.',
            '/**\n * @param args - { filePath }\n * @returns { ok:true, filePath, exists, size, mtime, error } 或 { ok:false, error }\n */',
          ),
          member(
            'readEntry',
            'readEntry(args: object): Promise<object>',
            '读取条目文件文本用于设置页预览（最多 8000 字符）。Read entry text for the settings preview.',
            '/**\n * @param args - { entryId }\n * @returns { ok:true, name, filePath, chars, size, truncated, text } 或 { ok:false, error }\n */',
          ),
          member(
            'listDirectory',
            'listDirectory(args: object): Promise<object>',
            '列出单层目录（文件夹优先），供设置页的应用内文件浏览器选择文件。List one directory level for the in-app file browser.',
            '/**\n * @param args - { dirPath }（缺省为 home；支持 ~；必须是绝对路径）\n * @returns { ok:true, path, parent, home, crumbs, dirs, files, truncated } 或 { ok:false, error }\n */',
          ),
          member(
            'pickFolder',
            'pickFolder(args: object): Promise<object>',
            '打开系统文件夹选择器；取消返回 dirPath:null，选择器不可用时回退到应用内浏览。Open the OS folder chooser.',
            '/**\n * @param args - { startPath? }\n * @returns { ok:true, dirPath, cancelled?, unavailable?, error? }\n */',
          ),
          member(
            'getGlobal',
            'getGlobal(args: object): Promise<object>',
            '读取全局 Agent 设置：编写文本、上传文件全文与编译测试开关。Read the global agent settings.',
            '/**\n * @returns { ok:true, global: { text, textChars, files, compileTestAfterDev, active, totalChars, limits } }\n */',
          ),
          member(
            'saveGlobalText',
            'saveGlobalText(args: object): Promise<object>',
            '保存「编写」形式的全局 Agent 内容（所有会话自动生效；空字符串可清除）。Save the authored global-agent text.',
            '/**\n * @param args - { text: string }\n * @returns { ok:true, global } 或 { ok:false, error }\n */',
          ),
          member(
            'uploadGlobalFile',
            'uploadGlobalFile(args: object): Promise<object>',
            '上传一个纯文本文件作为全局 Agent 内容（保存文本副本，所有会话自动生效）。Upload a plain-text file as global-agent content.',
            '/**\n * @param args - { name: string, content: string }\n * @returns { ok:true, file, global } 或 { ok:false, error }\n */',
          ),
          member(
            'removeGlobalFile',
            'removeGlobalFile(args: object): Promise<object>',
            '删除一个上传的全局 Agent 文件。Remove an uploaded global-agent file.',
            '/**\n * @param args - { fileId: string }\n * @returns { ok:true, global } 或 { ok:false, error }\n */',
          ),
          member(
            'setCompileTestAfterDev',
            'setCompileTestAfterDev(args: object): Promise<object>',
            '切换内置的「开发完成后编译测试」开关（默认关闭），立即对所有会话生效。Toggle the built-in compile-and-test switch.',
            '/**\n * @param args - { enabled: boolean }\n * @returns { ok:true, compileTestAfterDev, global } 或 { ok:false, error }\n */',
          ),
        ],
        types: [],
      },
    ],
    events: [],
    objects: [],
  },
}

export default TYPERT
