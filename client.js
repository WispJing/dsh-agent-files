/**
 * dsh-agent-files 浏览器端 bundle（单文件，经 __ModuleLoader__ 加载）。
 *
 * 提供两个界面：
 *  - conversation.input.left：输入栏「Agent 文件」按钮 + 会话级多选面板
 *    （勾选立刻生效，仅对当前会话注入）；
 *  - settings.section（id: agent-files）：独立设置标签页，预配置多份
 *    agent 文件条目（显示名称 / 文件路径 / 说明）。文件通过「选择文件…」用系统
 *    文件夹选择器定位目录，再在应用内文件列表中点选，无需手打路径（仍可手动填写）。
 *
 * 数据通道：remote.agentFiles.*（Typert RPC，见 ./typert.host.js）。
 * 槽位 props.sessionId → 会话级选择的 key。
 *
 * 红线：网关返回 {ok, value|error} 包装，host.call 里必须解包。
 * 样式全部使用 --dsw-* 主题变量，跟随全局亮/暗主题；样式随组件渲染，卸载即清理。
 * 两套样式表共用同一前缀但类名不重叠（面板用 daf-p-*，设置页用其余 daf-*）。
 */

window.__ModuleLoader__.load({
  id: 'dsh-agent-files',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    /** Client 端 locale 命名空间（仅本 bundle 使用）。 */
    const LOCALE_NS = 'dsh-agent-files'
    /** 设置页 section id：单开一个标签，不进入 dsh 自带设置的其它页面。 */
    const SECTION_ID = 'agent-files'
    /** 同页两个组件（输入栏按钮 / 设置页）之间的配置变更通知。 */
    const CONFIG_EVENT = 'dsh-agent-files:config-changed'
    /** 注入上限（与 Host 的 MAX_FILE_CHARS / MAX_TOTAL_CHARS 对应，仅用于文案）。 */
    const MAX_FILE_CHARS = 60000
    const MAX_TOTAL_CHARS = 160000
    /** 全局 Agent 上限（与 Host 常量对应，仅用于文案与前端预校验）。 */
    const MAX_GLOBAL_TEXT_CHARS = 60000
    const MAX_GLOBAL_FILE_CHARS = 60000
    const MAX_GLOBAL_FILES = 20
    const MAX_GLOBAL_TOTAL_CHARS = 160000
    /** 浏览器端读取前的大小上限（避免把巨型文件读进内存；真正限额按字符数判断）。 */
    const MAX_GLOBAL_UPLOAD_MB = 4

    // ── 文案 ───────────────────────────────────────────────────────────────
    const zh = {
      'nav.label': 'Agent 文件',
      'button.empty': 'Agent 文件',
      'button.active': '{n} 个文件',
      'panel.title': 'Agent 文件',
      'panel.sub': '会话选择生效 · 全局 Agent 始终生效',
      'panel.search': '搜索名称或路径…',
      'panel.emptyTitle': '尚未配置 agent 文件',
      'panel.emptyBody': '打开 设置 → Agent 文件，点「添加文件」→「选择文件…」，从文件夹里挑一个文件。然后回到这里为当前会话勾选；也可以在该设置页配置全局 Agent，让它对所有会话自动生效。',
      'panel.emptyAction': '如何添加？',
      'panel.manageHint': '请打开「设置 → Agent 文件」添加文件或配置全局 Agent。',
      'panel.selected': '已选 {n} 个 · 仅当前会话生效',
      'panel.none': '未选择任何文件 · 仅当前会话生效',
      'panel.noneGlobal': '未选择会话文件 · 全局 Agent 仍生效',
      'panel.globalActive': '全局自动生效：{detail}',
      'panel.globalInactive': '全局 Agent 未配置',
      'panel.globalText': '编写内容 {n} 字符',
      'panel.globalFiles': '上传文件 {n} 个',
      'panel.compileOff': '编译测试已关闭',
      'panel.buttonGlobal': '全局',
      'panel.globalOnly': '全局生效',
      'panel.unreadable': '不可读',
      'panel.noSession': '未获取到会话标识，无法限定到本次会话',
      'panel.loadFailed': '读取 agent 文件配置失败',
      'panel.close': '关闭面板',
      'panel.reading': '读取中…',
      'panel.noMatch': '没有匹配「{q}」的 agent 文件',
      'panel.overflow': '文件较大，注入时会截断',
      'settings.title': 'Agent 文件',
      'settings.intro': '预配置可在输入栏为当前会话勾选的 agent 文件，并在「全局 Agent」中配置对所有会话自动生效的内容：直接编写、上传文件，以及内置的编译测试开关。会话文件只注入当前会话，全局内容始终注入。',
      'settings.add': '添加文件',
      'settings.refresh': '刷新',
      'settings.storage': '配置保存在 ~/.dsh/storages/dsh-agent-files/agents.json（含全局编写内容与上传文件的文本副本）；插件不会把任何文件内容发送到网络，也不会改写或移动原文件。',
      'settings.emptyTitle': '还没有配置任何 agent 文件',
      'settings.emptyBody': '点击「添加文件」，选一个文件即可。文件可以是任意纯文本：角色设定、项目规范、检查清单、写作要求等。',
      'settings.name': '显示名称',
      'settings.namePlaceholder': '例如：代码审查规则（留空则用文件名）',
      'settings.path': '文件',
      'settings.pathPlaceholder': '选择文件后自动填入；也可手动粘贴绝对路径',
      'settings.pathHint': '「选择文件…」直接在应用内打开文件列表（从上次使用的文件夹或用户主目录开始）：点文件夹进入，点文件名即选中。需要跳到别的磁盘时点列表上方的「选择其它文件夹…」，用系统的文件夹选择窗口定位。也可手动填写绝对路径。',
      'settings.limits': '注入上限：单文件 {file} 字符、单次合计 {total} 字符，超出部分会被截断并在上下文中注明。',
      'settings.description': '说明（可选）',
      'settings.descriptionPlaceholder': '一句话说明这份文件在什么时候用',
      'settings.chooseFile': '选择文件…',
      'settings.checkPath': '检查',
      'settings.checking': '检查中…',
      'settings.save': '保存',
      'settings.saving': '保存中…',
      'settings.cancel': '取消',
      'settings.edit': '编辑',
      'settings.preview': '预览',
      'settings.delete': '删除',
      'settings.confirmDelete': '确认删除',
      'settings.exists': '文件正常',
      'settings.missing': '文件不可读',
      'settings.overflow': '文件较大，注入时会截断到前 {n} 个字符',
      'settings.loadFailed': '读取配置失败：agentFiles RPC 服务不可用（请确认插件已安装，然后重新加载页面或重启应用）。',
      'settings.saved': '已保存',
      'settings.deleted': '已删除',
      'settings.refreshed': '状态已刷新',
      'settings.refreshFailed': '刷新失败，请查看上方错误信息',
      'settings.pathOk': '可读取',
      'settings.pathBad': '不可读',
      'settings.previewTitle': '内容预览',
      'settings.previewEmpty': '（文件为空）',
      'settings.previewTruncated': '仅显示前 8000 字符，文件共 {n}',
      'settings.previewFailed': '读取失败',
      'settings.errorName': '请填写显示名称',
      'settings.errorPath': '请先选择一个文件，或填写绝对路径',
      'settings.chars': '{n} 字符',
      'settings.unsaved': '有未保存的修改，确定放弃？',
      'settings.pickerUnavailable': '系统文件夹选择器不可用，已在应用内浏览；可直接在下方列表中进入文件夹。',
      'settings.pickerError': '打开系统文件夹选择器失败：',
      'settings.browseTitle': '选择文件',
      'settings.browseUp': '上一级',
      'settings.browsePickFolder': '选择其它文件夹…',
      'settings.browseFilter': '筛选文件或文件夹…',
      'settings.browseEmpty': '这个文件夹里没有可显示的内容',
      'settings.browseNoMatch': '没有匹配的条目',
      'settings.browseTruncated': '条目过多，仅显示前 500 项',
      'settings.browseLoading': '读取文件夹…',
      'settings.browseError': '无法读取该文件夹',
      'settings.browseHint': '点文件夹继续进入，点文件名即可选中；支持 .md / .txt / .json 等任意文本文件。',
      'settings.browseSelected': '已选择',
      'settings.fileTooBig': '这个文件较大，注入时会截断到前 {n} 个字符',
      'settings.noEntries': '没有条目',
      'settings.global.title': '全局 Agent',
      'settings.global.intro': '全局 Agent 内容会注入每个会话，无需在输入栏勾选。可以直接编写，也可以上传纯文本文件；两种形式可同时生效，并在注入时优先占用额度。下方的内置开关同样对所有会话生效。',
      'settings.global.active': '已生效：{detail} · 所有会话自动应用',
      'settings.global.inactive': '尚未配置全局 Agent 内容',
      'settings.global.tabWrite': '编写',
      'settings.global.tabUpload': '上传文件',
      'settings.global.writeLabel': '全局 Agent 内容',
      'settings.global.writePlaceholder': '在这里直接编写对所有会话生效的指令，例如角色设定、通用规范、检查清单…',
      'settings.global.writeHint': '保存后立即对所有会话生效；留空并保存可清除编写内容。',
      'settings.global.save': '保存全局内容',
      'settings.global.saving': '保存中…',
      'settings.global.saved': '全局 Agent 内容已保存，所有会话自动生效',
      'settings.global.charCount': '{n} / {max} 字符',
      'settings.global.tooLong': '内容超过 {max} 字符上限（当前 {n} 字符），请精简后再保存。',
      'settings.global.unsaved': '有未保存的修改',
      'settings.global.reset': '还原',
      'settings.global.uploadHint': '从本机选择纯文本文件（如 .md、.txt、.json）。文件文本会复制保存到插件配置目录，原文件之后移动或删除不影响使用；插件不会上传到网络。单个文件最多 {file} 字符，最多 {count} 个文件，全局内容合计最多 {total} 字符。',
      'settings.global.uploadButton': '上传文件…',
      'settings.global.uploading': '上传中…',
      'settings.global.uploaded': '已上传「{name}」，所有会话自动生效',
      'settings.global.uploadedMany': '已上传 {n} 个文件，所有会话自动生效',
      'settings.global.uploadEmpty': '还没有上传全局 Agent 文件',
      'settings.global.fileMeta': '{size} · {chars} 字符 · {time}',
      'settings.global.previewTitle': '上传文件预览',
      'settings.global.binary': '文件「{name}」看起来不是纯文本，无法上传。',
      'settings.global.fileTooLarge': '文件「{name}」超过 {max} 字符上限（当前 {n} 字符），请精简后再上传。',
      'settings.global.fileUnreadable': '无法读取文件「{name}」',
      'settings.global.fileDeleted': '已删除上传文件',
      'settings.global.uploadTooMany': '最多只能上传 {max} 个全局 Agent 文件（当前已有 {current} 个）。',
      'settings.global.fileTooBigBytes': '文件「{name}」过大（超过 {max} MB），请上传纯文本文件。',
      'settings.global.loadFailed': '读取全局 Agent 设置失败，请点击「刷新」重试。',
      'settings.global.switchTitle': '开发完成后编译测试',
      'settings.global.switchDesc': '关闭（默认）：开发完成后跳过项目构建、编译与测试命令，并在总结中说明哪些内容未经验证；开启：恢复正常验证行为。仅当用户在当前请求中明确要求编译测试时才例外。',
      'settings.global.switchError': '保存开关失败：{error}',
      'settings.global.builtinTitle': '内置全局规则',
      'settings.global.builtinNote': '该开关替代原来的「编译测试开关」插件，同样对所有会话立即生效。',
      'settings.global.summaryText': '编写内容 {n} 字符',
      'settings.global.summaryFiles': '上传文件 {n} 个',
    }

    const en = {
      'nav.label': 'Agent files',
      'button.empty': 'Agent files',
      'button.active': '{n} files',
      'panel.title': 'Agent files',
      'panel.sub': 'Session picks · global always on',
      'panel.search': 'Search name or path…',
      'panel.emptyTitle': 'No agent file configured',
      'panel.emptyBody': 'Open Settings → Agent files, choose "Add file" → "Choose file…" and pick a file. Then come back here and tick it for this session. You can also configure a global Agent there to apply to every session automatically.',
      'panel.emptyAction': 'How do I add one?',
      'panel.manageHint': 'Open "Settings → Agent files" to add files or configure the global Agent.',
      'panel.selected': '{n} selected · this session only',
      'panel.none': 'No file selected · this session only',
      'panel.noneGlobal': 'No session file · global Agent still applies',
      'panel.globalActive': 'Global always on: {detail}',
      'panel.globalInactive': 'No global Agent configured',
      'panel.globalText': 'authored text {n} chars',
      'panel.globalFiles': 'uploaded files: {n}',
      'panel.compileOff': 'compile/test off',
      'panel.buttonGlobal': 'Global',
      'panel.globalOnly': 'Global on',
      'panel.unreadable': 'unreadable',
      'panel.noSession': 'No session identifier, so the choice cannot be scoped to this session',
      'panel.loadFailed': 'Could not load the agent file configuration',
      'panel.close': 'Close panel',
      'panel.reading': 'Loading…',
      'panel.noMatch': 'No agent file matches “{q}”',
      'panel.overflow': 'Large file, injection will be truncated',
      'settings.title': 'Agent files',
      'settings.intro': 'Pre-configure agent files that you can tick for the current session from the composer, and configure the global Agent (authored text, uploaded files and the built-in compile/test switch) that applies to every session automatically.',
      'settings.add': 'Add file',
      'settings.refresh': 'Refresh',
      'settings.storage': 'Stored in ~/.dsh/storages/dsh-agent-files/agents.json, including global-authored text and local text copies of uploaded files. The plugin never sends file text over the network and never edits or moves the original files.',
      'settings.emptyTitle': 'No agent file configured yet',
      'settings.emptyBody': 'Choose "Add file" and pick a file. Any plain text file works: a role description, project rules, a checklist, writing guidelines.',
      'settings.name': 'Display name',
      'settings.namePlaceholder': 'e.g. Code review rules (file name is used when empty)',
      'settings.path': 'File',
      'settings.pathPlaceholder': 'Filled after choosing a file; you can paste an absolute path',
      'settings.pathHint': '"Choose file…" opens an in-app file list (starting at the last folder or your home directory): click a folder to enter it, click a file name to select it. Use "Choose another folder…" above the list to jump elsewhere with the system folder chooser. A pasted absolute path also works.',
      'settings.limits': 'Injection caps: {file} characters per file and {total} per request; anything beyond is truncated and noted in the context.',
      'settings.description': 'Note (optional)',
      'settings.descriptionPlaceholder': 'One line about when this file applies',
      'settings.chooseFile': 'Choose file…',
      'settings.checkPath': 'Check',
      'settings.checking': 'Checking…',
      'settings.save': 'Save',
      'settings.saving': 'Saving…',
      'settings.cancel': 'Cancel',
      'settings.edit': 'Edit',
      'settings.preview': 'Preview',
      'settings.delete': 'Delete',
      'settings.confirmDelete': 'Confirm delete',
      'settings.exists': 'File readable',
      'settings.missing': 'File unreadable',
      'settings.overflow': 'Large file: injection is cut to the first {n} characters',
      'settings.loadFailed': 'Could not load the configuration: the agentFiles RPC service is unavailable (check that the plugin is installed, then reload the page or restart the app).',
      'settings.saved': 'Saved',
      'settings.deleted': 'Deleted',
      'settings.refreshed': 'Status refreshed',
      'settings.refreshFailed': 'Refresh failed; see the error above',
      'settings.pathOk': 'readable',
      'settings.pathBad': 'unreadable',
      'settings.previewTitle': 'Content preview',
      'settings.previewEmpty': '(empty file)',
      'settings.previewTruncated': 'First 8000 characters shown; file has {n}',
      'settings.previewFailed': 'Could not read the file',
      'settings.errorName': 'Enter a display name',
      'settings.errorPath': 'Choose a file or enter an absolute path first',
      'settings.chars': '{n} chars',
      'settings.unsaved': 'Discard unsaved changes?',
      'settings.pickerUnavailable': 'The system folder chooser is unavailable, so the in-app browser opened instead; enter folders from the list below.',
      'settings.pickerError': 'Could not open the system folder chooser: ',
      'settings.browseTitle': 'Choose a file',
      'settings.browseUp': 'Up',
      'settings.browsePickFolder': 'Choose another folder…',
      'settings.browseFilter': 'Filter files or folders…',
      'settings.browseEmpty': 'Nothing to show in this folder',
      'settings.browseNoMatch': 'No matching entry',
      'settings.browseTruncated': 'Too many entries; showing the first 500',
      'settings.browseLoading': 'Reading folder…',
      'settings.browseError': 'Could not read that folder',
      'settings.browseHint': 'Click a folder to enter it, click a file name to select it. Any plain text file works (.md, .txt, .json, …).',
      'settings.browseSelected': 'Selected',
      'settings.fileTooBig': 'This file is large: injection is cut to the first {n} characters',
      'settings.noEntries': 'No entries',
      'settings.global.title': 'Global Agent',
      'settings.global.intro': 'Global Agent content is injected into every session without picking it in the composer. Author text directly or upload plain-text files; both forms can be active together and take priority in the injection budget. The built-in switch below also applies to every session.',
      'settings.global.active': 'Active: {detail} · applied to every session',
      'settings.global.inactive': 'No global Agent content configured',
      'settings.global.tabWrite': 'Write',
      'settings.global.tabUpload': 'Upload file',
      'settings.global.writeLabel': 'Global Agent text',
      'settings.global.writePlaceholder': 'Write instructions that apply to every session: role, general rules, checklists…',
      'settings.global.writeHint': 'Saving applies it to every session immediately; save an empty text to clear it.',
      'settings.global.save': 'Save global text',
      'settings.global.saving': 'Saving…',
      'settings.global.saved': 'Global Agent text saved; it now applies to every session',
      'settings.global.charCount': '{n} / {max} chars',
      'settings.global.tooLong': 'The text exceeds the {max}-character limit ({n} now). Shorten it before saving.',
      'settings.global.unsaved': 'Unsaved changes',
      'settings.global.reset': 'Reset',
      'settings.global.uploadHint': 'Choose plain-text files from this machine (.md, .txt, .json, …). Their text is copied into the plugin configuration, so moving or deleting the originals later does not break it; nothing is sent over the network. Limits: {file} chars per file, {count} files, {total} chars in total.',
      'settings.global.uploadButton': 'Upload files…',
      'settings.global.uploading': 'Uploading…',
      'settings.global.uploaded': 'Uploaded "{name}"; it now applies to every session',
      'settings.global.uploadedMany': 'Uploaded {n} files; they now apply to every session',
      'settings.global.uploadEmpty': 'No global Agent files uploaded yet',
      'settings.global.fileMeta': '{size} · {chars} chars · {time}',
      'settings.global.previewTitle': 'Uploaded file preview',
      'settings.global.binary': '"{name}" does not look like plain text and cannot be uploaded.',
      'settings.global.fileTooLarge': '"{name}" exceeds the {max}-character limit ({n} now). Shorten it before uploading.',
      'settings.global.fileUnreadable': 'Could not read "{name}"',
      'settings.global.fileDeleted': 'Uploaded file deleted',
      'settings.global.uploadTooMany': 'At most {max} global Agent files can be uploaded ({current} already present).',
      'settings.global.fileTooBigBytes': '"{name}" is too large (over {max} MB). Upload a plain-text file.',
      'settings.global.loadFailed': 'Could not load the global Agent settings. Choose "Refresh" to retry.',
      'settings.global.switchTitle': 'Compile and test after development',
      'settings.global.switchDesc': 'Off (default): after writing code, skip project builds, compilation and tests and note what stays unverified; on: restore normal verification. An explicit request from the user to run them still wins.',
      'settings.global.switchError': 'Could not save the switch: {error}',
      'settings.global.builtinTitle': 'Built-in global rule',
      'settings.global.builtinNote': 'This switch replaces the former Compile & test switch plugin and also applies to every session immediately.',
      'settings.global.summaryText': 'authored text {n} chars',
      'settings.global.summaryFiles': 'uploaded files: {n}',
    }

    const dictionaries = { zh, en }

    /** 取翻译函数：优先宿主注入的 props.t，缺失时按当前语言回退内置字典。
     *  返回的函数引用恒定（props.t / 语言都走 ref），避免依赖它的 useCallback/useEffect 反复重建。 */
    function useTranslator(props, locale) {
      const injectedRef = React.useRef(null)
      injectedRef.current = props && typeof props.t === 'function' ? props.t : null
      const localeRef = React.useRef(locale)
      localeRef.current = locale
      return React.useCallback((key, params) => {
        let text = ''
        const injected = injectedRef.current
        if (injected !== null) {
          try {
            const value = injected(key)
            if (typeof value === 'string' && value !== '' && value !== key) text = value
          } catch (err) { /* 回退字典 */ }
        }
        if (!text) {
          let dict = dictionaries.zh
          const service = localeRef.current
          if (service !== undefined && typeof service.getSnapshot === 'function') {
            try {
              const active = String(service.getSnapshot().active || '')
              if (active && !active.startsWith('zh')) dict = dictionaries.en
            } catch (err) { /* 保持 zh */ }
          }
          text = typeof dict[key] === 'string' ? dict[key] : key
        }
        if (params !== undefined && params !== null) {
          text = text.replace(/\{(\w+)\}/g, (match, name) => (params[name] === undefined ? match : String(params[name])))
        }
        return text
      }, [])
    }

    // ── 图标（内联 SVG，跟随 currentColor）────────────────────────────────
    function icon(size, className, children) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.75,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        className: className || '',
        'aria-hidden': true,
      }, children)
    }
    const IconFile = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p1', d: 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z' }),
      h('path', { key: 'p2', d: 'M14 2v6h6' }),
      h('path', { key: 'p3', d: 'M8 13h8' }),
      h('path', { key: 'p4', d: 'M8 17h5' }),
    ])
    const IconFolder = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p', d: 'M4 20a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2Z' }),
    ])
    const IconCheck = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p', d: 'M20 6 9 17l-5-5' }),
    ])
    const IconClose = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p1', d: 'M18 6 6 18' }),
      h('path', { key: 'p2', d: 'm6 6 12 12' }),
    ])
    const IconPlus = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p1', d: 'M5 12h14' }),
      h('path', { key: 'p2', d: 'M12 5v14' }),
    ])
    const IconSearch = (p) => icon((p && p.size) || 14, p && p.className, [
      h('circle', { key: 'c', cx: 11, cy: 11, r: 8 }),
      h('path', { key: 'p', d: 'm21 21-4.35-4.35' }),
    ])
    const IconAlert = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p1', d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z' }),
      h('path', { key: 'p2', d: 'M12 9v4' }),
      h('path', { key: 'p3', d: 'M12 17h.01' }),
    ])
    const IconRefresh = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p1', d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8' }),
      h('path', { key: 'p2', d: 'M21 3v5h-5' }),
      h('path', { key: 'p3', d: 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16' }),
      h('path', { key: 'p4', d: 'M8 16H3v5' }),
    ])
    const IconTrash = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p1', d: 'M3 6h18' }),
      h('path', { key: 'p2', d: 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6' }),
      h('path', { key: 'p3', d: 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2' }),
    ])
    const IconEdit = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p', d: 'M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z' }),
    ])
    const IconEye = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p', d: 'M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z' }),
      h('circle', { key: 'c', cx: 12, cy: 12, r: 3 }),
    ])
    const IconChevronDown = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p', d: 'm6 9 6 6 6-6' }),
    ])
    const IconArrowUp = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p1', d: 'M12 19V5' }),
      h('path', { key: 'p2', d: 'm5 12 7-7 7 7' }),
    ])
    const IconGlobe = (p) => icon((p && p.size) || 14, p && p.className, [
      h('circle', { key: 'c', cx: 12, cy: 12, r: 9 }),
      h('path', { key: 'p1', d: 'M3 12h18' }),
      h('path', { key: 'p2', d: 'M12 3a15 15 0 0 1 0 18' }),
      h('path', { key: 'p3', d: 'M12 3a15 15 0 0 0 0 18' }),
    ])
    const IconUpload = (p) => icon((p && p.size) || 14, p && p.className, [
      h('path', { key: 'p1', d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }),
      h('path', { key: 'p2', d: 'm17 8-5-5-5 5' }),
      h('path', { key: 'p3', d: 'M12 3v12' }),
    ])

    // ── 样式（随组件渲染，卸载即移除）────────────────────────────────────
    /** 共享：主题变量别名 + 两套样式共用的控件。 */
    const BASE_CSS = `
      .daf-root, .daf-settings {
        --daf-accent: var(--dsw-alias-brand-primary);
        --daf-soft: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
        --daf-ok: var(--dsw-alias-state-success-primary, #22c55e);
        --daf-warn: var(--dsw-alias-state-warn-primary, #f59e0b);
        --daf-danger: var(--dsw-alias-state-error-primary, #ef4444);
        --daf-r-sm: 8px;
        --daf-r: 12px;
        --daf-sel: color-mix(in srgb, var(--dsw-alias-label-secondary) 10%, transparent);
        --daf-menu: var(--dsw-specific-menu, var(--dsw-alias-bg-layer-2));
        --daf-panel-bg: var(--dsw-alias-bg-layer-1);
      }
      .daf-iconbtn {
        flex:none; width:22px; height:22px; padding:0; display:inline-flex; align-items:center; justify-content:center;
        border:0; border-radius:6px; background:transparent; cursor:pointer;
        color:var(--dsw-alias-label-secondary);
      }
      .daf-iconbtn:hover { color:var(--dsw-alias-label-primary); background:var(--daf-soft); }
      .daf-iconbtn:focus-visible { outline:2px solid var(--daf-accent); outline-offset:1px; }
      .daf-link {
        flex:none; border:0; background:transparent; padding:2px 4px; border-radius:5px;
        font:inherit; font-size:11px; color:var(--dsw-alias-brand-primary); cursor:pointer;
      }
      .daf-link:hover { background:var(--daf-soft); }
      .daf-link:focus-visible { outline:2px solid var(--daf-accent); outline-offset:1px; }
      .daf-spinner {
        display:inline-block; width:12px; height:12px; box-sizing:border-box;
        border:2px solid currentColor; border-right-color:transparent; border-radius:50%;
        animation:daf-spin .8s linear infinite;
      }
      @keyframes daf-spin { to { transform:rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) {
        .daf-root *, .daf-settings * { transition:none !important; animation:none !important; }
      }
    `

    /** 输入栏：胶囊按钮 + 会话级多选面板 + 轻提示。 */
    const INPUT_CSS = `
      .daf-root {
        position:relative; display:inline-flex; align-items:center; min-width:0; flex:0 1 auto;
        border-radius:24px; transition:background-color .18s ease;
      }
      .daf-root:hover, .daf-root.is-open { background:var(--dsw-alias-interactive-bg-hover); }
      .daf-btn {
        display:inline-flex; align-items:center; gap:6px; height:28px; padding:0 8px;
        min-width:112px; max-width:180px; box-sizing:border-box;
        font-size:13px; line-height:1; font-family:inherit;
        color:var(--dsw-alias-label-primary); background:transparent;
        border:0; border-radius:24px; cursor:pointer;
      }
      .daf-btn:focus-visible { outline:2px solid var(--daf-accent); outline-offset:1px; }
      .daf-btn.is-busy { opacity:.75; }
      .daf-btn-icon { flex:none; display:inline-flex; color:var(--dsw-alias-label-secondary); }
      .daf-btn.is-active .daf-btn-icon { color:var(--daf-accent); }
      .daf-btn-label {
        flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis;
        white-space:nowrap; text-align:left;
      }
      .daf-btn.is-active .daf-btn-label { font-weight:600; }
      .daf-btn-global {
        flex:none; display:inline-flex; align-items:center; height:16px; padding:0 5px; box-sizing:border-box;
        font-size:10px; line-height:1; font-weight:500; border-radius:999px;
        color:var(--dsw-alias-brand-primary); background:var(--daf-soft);
      }
      .daf-count {
        flex:none; min-width:16px; height:16px; padding:0 4px; box-sizing:border-box;
        display:inline-flex; align-items:center; justify-content:center;
        font-size:10px; line-height:1; border-radius:999px;
        color:var(--dsw-alias-brand-primary); background:var(--daf-soft);
      }
      .daf-caret { flex:none; display:inline-flex; color:var(--dsw-alias-label-secondary); transition:transform .18s ease; }
      .daf-caret.is-open { transform:rotate(180deg); }

      .daf-panel {
        position:absolute; bottom:calc(100% + 8px); left:0; z-index:150;
        width:min(400px, calc(100vw - 32px)); box-sizing:border-box;
        max-height:min(520px, calc(100vh - 140px)); overflow-y:auto;
        background:var(--daf-panel-bg); border:1px solid var(--dsw-alias-border-l1);
        border-radius:var(--daf-r); color:var(--dsw-alias-label-primary);
        box-shadow:var(--dsw-shadow-lv3, 0 8px 24px rgba(0,0,0,.18));
        font-size:12px; line-height:18px; cursor:default; text-align:left;
      }
      .daf-panel-head {
        position:sticky; top:0; z-index:1; display:flex; align-items:flex-start; gap:8px;
        padding:11px 14px; border-bottom:1px solid var(--dsw-alias-border-l1);
        background:var(--daf-panel-bg); border-radius:var(--daf-r) var(--daf-r) 0 0;
      }
      .daf-panel-titles { display:flex; flex-direction:column; gap:1px; min-width:0; flex:1 1 auto; }
      .daf-panel-title { font-weight:600; font-size:13px; margin:0; }
      .daf-panel-sub { color:var(--dsw-alias-label-secondary); font-size:11px; margin:0; }
      .daf-p-search { position:relative; margin:8px 10px 2px; }
      .daf-p-search .daf-p-search-icon {
        position:absolute; left:8px; top:50%; transform:translateY(-50%);
        display:inline-flex; color:var(--dsw-alias-label-secondary); pointer-events:none;
      }
      .daf-p-search input {
        width:100%; height:32px; box-sizing:border-box; padding:0 10px 0 28px;
        font:inherit; font-size:12px; color:var(--dsw-alias-label-primary);
        background:var(--dsw-alias-bg-input, transparent);
        border:1px solid var(--dsw-alias-border-l1); border-radius:var(--daf-r-sm); outline:none;
      }
      .daf-p-search input:focus { border-color:var(--daf-accent); box-shadow:0 0 0 3px var(--daf-soft); }
      .daf-p-search input::placeholder { color:var(--dsw-alias-label-secondary); }
      .daf-p-list { display:flex; flex-direction:column; gap:6px; padding:8px; }
      .daf-p-item {
        display:flex; align-items:flex-start; gap:8px; width:100%; box-sizing:border-box;
        padding:8px 10px; text-align:left; font:inherit; color:inherit; cursor:pointer;
        border:1px solid var(--dsw-alias-border-l1); border-radius:var(--daf-r); background:transparent;
        transition:background-color .15s ease, border-color .15s ease;
      }
      .daf-p-item:hover { background:var(--daf-sel); }
      .daf-p-item.is-selected { background:var(--daf-sel); border-color:var(--dsw-alias-border-l2, var(--dsw-alias-border-l1)); }
      .daf-p-item:focus-visible { outline:2px solid var(--daf-accent); outline-offset:1px; }
      .daf-p-check {
        flex:none; width:16px; height:16px; margin-top:2px; box-sizing:border-box;
        display:inline-flex; align-items:center; justify-content:center;
        border:1px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l1)); border-radius:5px;
        color:#fff; background:transparent;
      }
      .daf-p-item.is-selected .daf-p-check { background:var(--daf-accent); border-color:var(--daf-accent); }
      .daf-p-body { display:flex; flex-direction:column; gap:2px; min-width:0; flex:1 1 auto; }
      .daf-p-head { display:flex; align-items:center; gap:6px; min-width:0; }
      .daf-p-name { font-weight:600; font-size:12px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
      .daf-p-warn {
        flex:none; display:inline-flex; align-items:center; gap:3px;
        font-size:10px; line-height:14px; color:var(--daf-warn);
      }
      .daf-p-desc { font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .daf-p-path { font-size:11px; line-height:15px; color:var(--dsw-alias-label-secondary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .daf-p-empty { padding:4px 10px 10px; display:flex; flex-direction:column; gap:6px; align-items:flex-start; }
      .daf-p-empty-title { font-weight:600; font-size:12px; }
      .daf-p-empty-body { color:var(--dsw-alias-label-secondary); font-size:11px; line-height:16px; }
      .daf-p-notice { display:flex; align-items:flex-start; gap:6px; padding:8px 12px; font-size:11px; line-height:16px; }
      .daf-p-notice.err { color:var(--daf-danger); }
      .daf-p-notice .icon { flex:none; display:inline-flex; margin-top:1px; }
      .daf-panel-foot {
        position:sticky; bottom:0; display:flex; align-items:center; justify-content:space-between; gap:8px;
        padding:8px 14px; border-top:1px solid var(--dsw-alias-border-l1);
        background:var(--daf-panel-bg); border-radius:0 0 var(--daf-r) var(--daf-r);
        color:var(--dsw-alias-label-secondary); font-size:11px;
      }
      .daf-p-foot-info { display:flex; flex-direction:column; gap:2px; min-width:0; }
      .daf-p-global { color:var(--dsw-alias-label-secondary); overflow:hidden; text-overflow:ellipsis; }
      .daf-p-global.is-on { color:var(--dsw-alias-brand-primary); }
      .daf-toast {
        position:fixed; right:16px; bottom:16px; z-index:3000;
        display:flex; align-items:center; gap:6px;
        padding:8px 12px; font-size:12px; line-height:16px;
        max-width:min(320px, calc(100vw - 32px));
        border-radius:var(--daf-r-sm); pointer-events:none;
        background:var(--daf-menu); border:1px solid var(--dsw-alias-border-l1);
        box-shadow:var(--dsw-shadow-lv3, 0 8px 24px rgba(0,0,0,.18));
        color:var(--dsw-alias-label-primary);
      }
      .daf-toast .icon { flex:none; display:inline-flex; color:var(--dsw-alias-brand-primary); }
    `

    /** 设置页：条目列表 + 编辑表单 + 应用内文件浏览器。 */
    const SETTINGS_CSS = `
      .daf-settings { display:flex; flex-direction:column; gap:12px; color:var(--dsw-alias-label-primary); }
      .daf-head { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; flex-wrap:wrap; }
      .daf-head-text { display:flex; flex-direction:column; gap:6px; min-width:0; flex:1 1 320px; }
      .daf-h2 { margin:0; font-size:15px; line-height:21px; font-weight:600; }
      .daf-p { margin:0; font-size:12px; line-height:18px; color:var(--dsw-alias-label-secondary); }
      .daf-actions { display:flex; align-items:center; gap:8px; flex:none; flex-wrap:wrap; }
      .daf-button {
        display:inline-flex; align-items:center; gap:6px; height:28px; padding:0 12px;
        box-sizing:border-box; font:inherit; font-size:12px; line-height:1;
        color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-1);
        border:1px solid var(--dsw-alias-border-l1); border-radius:var(--daf-r-sm); cursor:pointer;
        transition:background-color .15s ease, border-color .15s ease;
      }
      .daf-button:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); }
      .daf-button:disabled { opacity:.5; cursor:not-allowed; }
      .daf-button:focus-visible { outline:2px solid var(--daf-accent); outline-offset:1px; }
      .daf-button.primary { color:#fff; background:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); }
      .daf-button.primary:hover:not(:disabled) { filter:brightness(1.06); background:var(--dsw-alias-brand-primary); }
      .daf-button.danger { color:var(--daf-danger); }
      .daf-button.danger.is-confirm {
        color:var(--daf-danger); font-weight:600;
        border-color:color-mix(in srgb, var(--daf-danger) 55%, var(--dsw-alias-border-l1));
        background:color-mix(in srgb, var(--daf-danger) 10%, transparent);
      }
      .daf-button.small { height:26px; padding:0 8px; font-size:11px; }
      .daf-notice {
        display:flex; align-items:center; gap:6px; padding:8px 10px; border-radius:var(--daf-r-sm);
        font-size:12px; line-height:18px;
      }
      .daf-notice.ok { color:var(--daf-ok); background:color-mix(in srgb, var(--daf-ok) 10%, transparent); }
      .daf-notice.err { color:var(--daf-danger); background:color-mix(in srgb, var(--daf-danger) 10%, transparent); }
      .daf-notice .icon { flex:none; display:inline-flex; }

      .daf-card {
        display:flex; flex-direction:column; gap:10px; padding:12px 14px;
        border:1px solid var(--dsw-alias-border-l1); border-radius:var(--daf-r);
        background:var(--dsw-alias-bg-layer-1);
      }
      .daf-card-head { display:flex; align-items:flex-start; gap:10px; }
      .daf-card-icon { flex:none; display:inline-flex; margin-top:1px; color:var(--dsw-alias-label-secondary); }
      .daf-card-main { display:flex; flex-direction:column; gap:3px; min-width:0; flex:1 1 auto; }
      .daf-card-title { font-size:13px; line-height:19px; font-weight:600; overflow:hidden; text-overflow:ellipsis; }
      .daf-card-path {
        font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary); word-break:break-all;
      }
      .daf-card-desc { font-size:12px; line-height:18px; color:var(--dsw-alias-label-secondary); word-break:break-word; }
      .daf-card-tools { display:flex; align-items:center; gap:6px; flex:none; flex-wrap:wrap; justify-content:flex-end; }
      .daf-status { display:flex; align-items:center; gap:6px; font-size:11px; line-height:16px; flex-wrap:wrap; }
      .daf-status.ok { color:var(--daf-ok); }
      .daf-status.err { color:var(--daf-warn); }
      .daf-status .icon { flex:none; display:inline-flex; }
      .daf-status .muted { color:var(--dsw-alias-label-secondary); }
      .daf-warnline { display:flex; align-items:center; gap:5px; font-size:11px; line-height:16px; color:var(--daf-warn); }
      .daf-preview {
        margin-top:2px; padding:10px 12px; border-radius:var(--daf-r-sm);
        border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-2);
        display:flex; flex-direction:column; gap:6px;
      }
      .daf-preview-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
      .daf-preview-title { font-size:11px; font-weight:600; }
      .daf-preview-meta { font-size:11px; color:var(--dsw-alias-label-secondary); }
      .daf-pre {
        margin:0; max-height:220px; overflow:auto;
        font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size:11px; line-height:16px; white-space:pre-wrap; word-break:break-word;
        color:var(--dsw-alias-label-primary);
      }
      .daf-form { display:flex; flex-direction:column; gap:12px; }
      .daf-field { display:flex; flex-direction:column; gap:5px; }
      .daf-label { font-size:12px; line-height:18px; font-weight:600; }
      .daf-input, .daf-textarea {
        width:100%; box-sizing:border-box; padding:7px 10px;
        font:inherit; font-size:12px; line-height:18px; color:var(--dsw-alias-label-primary);
        background:var(--dsw-alias-bg-input, transparent);
        border:1px solid var(--dsw-alias-border-l1); border-radius:var(--daf-r-sm); outline:none;
      }
      .daf-input { height:32px; }
      .daf-textarea { min-height:56px; resize:vertical; }
      .daf-input:focus, .daf-textarea:focus { border-color:var(--daf-accent); box-shadow:0 0 0 3px var(--daf-soft); }
      .daf-input::placeholder, .daf-textarea::placeholder { color:var(--dsw-alias-label-secondary); }
      .daf-input.mono { font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
      .daf-row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
      .daf-row .daf-input { flex:1 1 240px; min-width:0; }
      .daf-hint { margin:0; font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary); }
      .daf-fielderr { font-size:11px; line-height:16px; color:var(--daf-danger); }
      .daf-form-foot { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
      .daf-empty {
        display:flex; flex-direction:column; gap:6px; align-items:flex-start;
        padding:20px 16px; border:1px dashed var(--dsw-alias-border-l2, var(--dsw-alias-border-l1));
        border-radius:var(--daf-r);
      }

      /* 应用内文件浏览器 */
      .daf-browser {
        display:flex; flex-direction:column; gap:8px; padding:10px 12px;
        border:1px solid var(--dsw-alias-border-l1); border-radius:var(--daf-r);
        background:var(--dsw-alias-bg-layer-2);
      }
      .daf-browser-head { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
      .daf-crumbs { display:flex; align-items:center; gap:2px; flex:1 1 auto; min-width:0; flex-wrap:wrap; }
      .daf-crumb {
        border:0; background:transparent; padding:2px 4px; border-radius:5px;
        font:inherit; font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary);
        cursor:pointer; max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
      }
      .daf-crumb:hover { background:var(--daf-soft); color:var(--dsw-alias-label-primary); }
      .daf-crumb.is-current { color:var(--dsw-alias-label-primary); font-weight:600; }
      .daf-crumb-sep { color:var(--dsw-alias-label-secondary); font-size:10px; }
      .daf-browser-tools { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
      .daf-browser-tools .daf-input { flex:1 1 180px; height:28px; font-size:11px; }
      .daf-browser-list {
        display:flex; flex-direction:column; gap:2px; max-height:260px; overflow-y:auto;
        border-radius:var(--daf-r-sm); background:var(--dsw-alias-bg-layer-1);
        border:1px solid var(--dsw-alias-border-l1); padding:4px;
      }
      .daf-browser-item {
        display:flex; align-items:center; gap:8px; width:100%; box-sizing:border-box;
        padding:6px 8px; text-align:left; font:inherit; font-size:12px; line-height:16px;
        color:var(--dsw-alias-label-primary); background:transparent;
        border:0; border-radius:6px; cursor:pointer;
      }
      .daf-browser-item:hover { background:var(--daf-sel); }
      .daf-browser-item:focus-visible { outline:2px solid var(--daf-accent); outline-offset:-1px; }
      .daf-browser-item .icon { flex:none; display:inline-flex; color:var(--dsw-alias-label-secondary); }
      .daf-browser-name { flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .daf-browser-meta { flex:none; font-size:11px; color:var(--dsw-alias-label-secondary); }
      .daf-browser-foot { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
      .daf-browser-empty { padding:10px 8px; font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary); }

      /* 全局 Agent：编写 / 上传文件 / 编译测试开关 */
      .daf-global {
        display:flex; flex-direction:column; gap:10px; padding:12px 14px;
        border:1px solid var(--dsw-alias-border-l1); border-radius:var(--daf-r);
        background:var(--dsw-alias-bg-layer-1);
      }
      .daf-global-head { display:flex; align-items:flex-start; gap:10px; }
      .daf-global-icon { flex:none; display:inline-flex; margin-top:2px; color:var(--dsw-alias-label-secondary); }
      .daf-global-main { display:flex; flex-direction:column; gap:3px; min-width:0; flex:1 1 auto; }
      .daf-global-title { margin:0; font-size:13px; line-height:19px; font-weight:600; }
      .daf-global-intro { margin:0; font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary); }
      .daf-global-status { display:flex; align-items:center; gap:5px; font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary); }
      .daf-global-status.is-on { color:var(--daf-accent); }
      .daf-global-status .icon { flex:none; display:inline-flex; }
      .daf-tabs {
        align-self:flex-start; display:inline-flex; align-items:center; gap:2px; padding:2px;
        border:1px solid var(--dsw-alias-border-l1); border-radius:var(--daf-r-sm);
        background:var(--dsw-alias-bg-layer-2);
      }
      .daf-tab {
        border:0; background:transparent; padding:4px 10px; border-radius:6px;
        font:inherit; font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary); cursor:pointer;
      }
      .daf-tab:hover { color:var(--dsw-alias-label-primary); }
      .daf-tab.is-active {
        color:var(--dsw-alias-label-primary); font-weight:600;
        background:var(--dsw-alias-bg-layer-1);
        box-shadow:0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent);
      }
      .daf-tab:focus-visible { outline:2px solid var(--daf-accent); outline-offset:-1px; }
      .daf-global-text { min-height:168px; }
      .daf-global-toolbar { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
      .daf-global-toolbar-left { display:flex; align-items:center; gap:8px; flex-wrap:wrap; min-width:0; }
      .daf-global-toolbar-right { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
      .daf-counter { font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
      .daf-counter.is-over { color:var(--daf-danger); }
      .daf-filelist { display:flex; flex-direction:column; gap:6px; }
      .daf-gfile {
        display:flex; align-items:flex-start; gap:8px; padding:8px 10px;
        border:1px solid var(--dsw-alias-border-l1); border-radius:var(--daf-r-sm);
        background:var(--dsw-alias-bg-layer-2);
      }
      .daf-gfile-icon { flex:none; display:inline-flex; margin-top:1px; color:var(--dsw-alias-label-secondary); }
      .daf-gfile-main { display:flex; flex-direction:column; gap:2px; min-width:0; flex:1 1 auto; }
      .daf-gfile-name { font-size:12px; line-height:18px; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .daf-gfile-meta { font-size:11px; line-height:16px; color:var(--dsw-alias-label-secondary); }
      .daf-gfile-tools { display:flex; align-items:center; gap:4px; flex:none; flex-wrap:wrap; justify-content:flex-end; }
      .daf-global-preview { margin-top:2px; }
      .daf-global-switch-row {
        display:flex; align-items:center; justify-content:space-between; gap:16px;
        padding-top:10px; border-top:1px solid var(--dsw-alias-border-l1);
      }
      .daf-global-switch-copy { display:flex; flex-direction:column; gap:3px; min-width:0; }
      .daf-global-switch-title { display:flex; align-items:center; gap:6px; font-size:12px; line-height:18px; font-weight:600; }
      .daf-switch {
        position:relative; flex:none; width:40px; height:22px; padding:0; box-sizing:border-box;
        border:1px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l1)); border-radius:999px;
        background:var(--dsw-alias-bg-layer-2); cursor:pointer;
      }
      .daf-switch .daf-knob {
        position:absolute; top:2px; left:2px; width:16px; height:16px; border-radius:50%;
        background:var(--dsw-alias-label-secondary); transition:left .15s ease, background .15s ease;
      }
      .daf-switch.is-on { background:var(--daf-accent); border-color:var(--daf-accent); }
      .daf-switch.is-on .daf-knob { left:20px; background:#fff; }
      .daf-switch:disabled { opacity:.45; cursor:not-allowed; }
      .daf-switch:focus-visible { outline:2px solid var(--daf-accent); outline-offset:2px; }
      .daf-hidden-input { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; border:0; }
    `

    // ── 客户端 codec（与 ./typert.host.js 清单一一对应）────────────────────
    // strict codec 契约要求 create() factory（remote.$mount → typert.remotes.register
    // 触发校验）。Client bundle 不能 require('zod')，因此手写带 parse/safeParse 的宽松 schema。
    function looseParse(value) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('dsh-agent-files: 服务端数据非法')
      }
      return value
    }
    const jsonObjectSchema = () => ({
      parse: looseParse,
      safeParse: (value) => {
        try { return { success: true, data: looseParse(value) } }
        catch (error) { return { success: false, error } }
      },
    })
    const codec = (typeSymbol) => ({ mode: 'strict', typeSymbol, create: jsonObjectSchema })
    const descriptor = (method) => ({
      id: 'dsh-agent-files#agentFiles/' + method,
      service: 'agentFiles',
      namespace: 'agentFiles',
      method,
      invocation: { kind: 'direct' },
      parameters: [
        { name: 'args', wire: 'args', source: 'json', codec: codec('dsh-agent-files#Args') },
      ],
      result: codec('dsh-agent-files#Result'),
    })

    const METHODS = [
      'listEntries', 'getSelection', 'selectEntries',
      'saveEntry', 'deleteEntry', 'inspectPath', 'readEntry',
      'listDirectory', 'pickFolder',
      'getGlobal', 'saveGlobalText', 'uploadGlobalFile',
      'removeGlobalFile', 'setCompileTestAfterDev',
    ]
    const CONTRIBUTION = {
      package: 'dsh-agent-files',
      descriptors: METHODS.map(descriptor),
    }

    // ── 小工具 ─────────────────────────────────────────────────────────────
    function formatSize(bytes) {
      const value = Number(bytes)
      if (!Number.isFinite(value) || value < 0) return '—'
      if (value < 1024) return value + ' B'
      if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB'
      return (value / (1024 * 1024)).toFixed(1) + ' MB'
    }

    function formatTime(at) {
      const value = Number(at)
      if (!Number.isFinite(value) || value <= 0) return ''
      const date = new Date(value)
      const pad = (n) => (n < 10 ? '0' + n : String(n))
      return date.getFullYear() + '/' + pad(date.getMonth() + 1) + '/' + pad(date.getDate()) +
        ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
    }

    /** 会话标识：宿主把 sessionId 放在槽位 props 上，其余字段作为兼容回退。 */
    function resolveSessionId(props) {
      const candidates = [
        props && props.sessionId,
        props && props.conversationId,
        props && props.conversation && props.conversation.id,
        props && props.agentId,
        props && props.agent && props.agent.id,
      ]
      for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate) return candidate
      }
      return undefined
    }

    /** 从文件路径推出所在文件夹（兼容 / 与 \\，保留盘符根）。空路径返回空串。 */
    function parentDirOf(filePath) {
      const text = String(filePath || '').trim()
      if (!text) return ''
      const index = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'))
      if (index <= 0) return ''
      const parent = text.slice(0, index)
      if (/^[A-Za-z]:$/.test(parent)) return parent + '\\'
      return parent
    }

    async function apply(ctx) {
      const slots = ctx.get('slots')
      if (slots === undefined) return

      const remote = ctx.get('remote')
      if (remote === undefined || typeof remote.$mount !== 'function') return
      const unmount = await remote.$mount(CONTRIBUTION)
      ctx.effect(() => () => { unmount() }, 'dsh-agent-files: remote contribution')
      const api = ctx.get('remote:agentFiles')
      if (api === undefined) return

      // 文案：成功注册后槽位会注入 props.t；失败也不影响渲染（组件回退内置字典）。
      const locale = ctx.get('locale')
      try {
        if (locale !== undefined && typeof locale.register === 'function') {
          ctx.effect(() => locale.register(LOCALE_NS, { zh, en }), 'dsh-agent-files: dictionaries')
        }
      } catch (err) {
        console.warn('[dsh-agent-files] locale register failed', err)
      }
      const translate = locale !== undefined && typeof locale.bind === 'function'
        ? (key) => {
            try { return locale.bind(LOCALE_NS)(key) } catch (err) { return zh[key] || key }
          }
        : (key) => zh[key] || key

      // 红线：网关返回 {ok, value|error} 包装，必须解包成业务结果
      const host = {
        call: async (method, payload) => {
          const result = await api[method](payload)
          if (result === null || typeof result !== 'object') throw new Error('agentFiles 服务无响应')
          if (result.ok !== true) {
            const detail = result.error !== undefined && result.error !== null
              ? (typeof result.error === 'string' ? result.error : result.error.message)
              : ''
            throw new Error(detail || '调用失败')
          }
          return result.value
        },
      }

      function notifyConfigChanged() {
        try { window.dispatchEvent(new CustomEvent(CONFIG_EVENT)) } catch (err) { /* ignore */ }
      }

      // ── 输入栏：会话级 agent 文件选择器 ────────────────────────────────
      function AgentFilesControl(props) {
        const t = useTranslator(props, locale)
        const sessionId = resolveSessionId(props)
        const [open, setOpen] = React.useState(false)
        const [entries, setEntries] = React.useState([])
        const [entryIds, setEntryIds] = React.useState([])
        const [loaded, setLoaded] = React.useState(false)
        const [busy, setBusy] = React.useState(false)
        const [error, setError] = React.useState(null)
        const [globalInfo, setGlobalInfo] = React.useState({
          active: false,
          textChars: 0,
          fileCount: 0,
          compileTestAfterDev: null,
        })
        const [query, setQuery] = React.useState('')
        const [toast, setToast] = React.useState(null)
        const queueRef = React.useRef(Promise.resolve())
        const desiredRef = React.useRef([])
        const confirmedRef = React.useRef([])
        const revisionRef = React.useRef(0)
        const rootRef = React.useRef(null)
        const toastTimerRef = React.useRef(null)

        const flash = React.useCallback((text) => {
          if (toastTimerRef.current) { try { toastTimerRef.current() } catch (err) { /* ignore */ } toastTimerRef.current = null }
          setToast(text)
          toastTimerRef.current = ctx.timeout(() => { setToast(null); toastTimerRef.current = null }, 3200)
        }, [])
        React.useEffect(() => () => {
          if (toastTimerRef.current) { try { toastTimerRef.current() } catch (err) { /* ignore */ } }
        }, [])

        const load = React.useCallback(async () => {
          try {
            await queueRef.current.catch(() => {})
            // 没有会话标识时也读取配置：全局 Agent 与条目列表仍然可用，只是不能保存会话选择。
            const res = await host.call('getSelection', sessionId === undefined ? {} : { sessionId })
            if (res && res.ok === true) {
              const nextIds = Array.isArray(res.entryIds) ? res.entryIds.filter((id) => typeof id === 'string') : []
              setEntries(Array.isArray(res.entries) ? res.entries : [])
              if (res.global !== null && typeof res.global === 'object') setGlobalInfo(res.global)
              setEntryIds(nextIds)
              desiredRef.current = nextIds.slice()
              confirmedRef.current = nextIds.slice()
              setError(null)
            } else {
              setError((res && res.error) || t('panel.loadFailed'))
            }
          } catch (err) {
            setError(String((err && err.message) || err) || t('panel.loadFailed'))
          } finally {
            setLoaded(true)
          }
        }, [sessionId, t])

        React.useEffect(() => { load() }, [load])
        React.useEffect(() => {
          const onChange = () => { load() }
          window.addEventListener(CONFIG_EVENT, onChange)
          return () => window.removeEventListener(CONFIG_EVENT, onChange)
        }, [load])

        // 展开时刷新一次（配置文件可能刚在设置页被改动）
        React.useEffect(() => {
          if (open) load()
        }, [open, load])

        // 外部点击 / Esc 关闭
        React.useEffect(() => {
          if (!open) return undefined
          const onMouseDown = (event) => {
            if (rootRef.current !== null && event.target instanceof Element && !rootRef.current.contains(event.target)) {
              setOpen(false)
            }
          }
          const onKeyDown = (event) => { if (event.key === 'Escape') setOpen(false) }
          document.addEventListener('mousedown', onMouseDown)
          document.addEventListener('keydown', onKeyDown)
          return () => {
            document.removeEventListener('mousedown', onMouseDown)
            document.removeEventListener('keydown', onKeyDown)
          }
        }, [open])

        const toggle = (id) => {
          if (sessionId === undefined) return
          const previous = desiredRef.current.slice()
          const next = previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id]
          desiredRef.current = next
          const revision = ++revisionRef.current
          setEntryIds(next)
          setError(null)
          setBusy(true)
          queueRef.current = queueRef.current
            .catch(() => {})
            .then(async () => {
              try {
                const res = await host.call('selectEntries', { sessionId, entryIds: next })
                if (!res || res.ok !== true) throw new Error((res && res.error) || '选择失败')
                confirmedRef.current = next.slice()
                if (revision === revisionRef.current) {
                  desiredRef.current = next.slice()
                  setEntryIds(Array.isArray(res.entryIds) ? res.entryIds : next)
                  setError(null)
                }
              } catch (err) {
                if (revision === revisionRef.current) {
                  const confirmed = confirmedRef.current.slice()
                  desiredRef.current = confirmed
                  setEntryIds(confirmed)
                  setError(String((err && err.message) || err))
                }
              } finally {
                if (revision === revisionRef.current) setBusy(false)
              }
            })
        }

        const selectedEntries = entryIds
          .map((id) => entries.find((entry) => entry.id === id))
          .filter(Boolean)
        const activeCount = selectedEntries.length
        const globalActive = globalInfo.active === true
        let label = t('button.empty')
        if (activeCount === 1) label = selectedEntries[0].name
        else if (activeCount > 1) label = t('button.active', { n: activeCount })
        else if (globalActive) label = t('panel.globalOnly')

        const globalParts = []
        if (Number(globalInfo.textChars) > 0) globalParts.push(t('panel.globalText', { n: globalInfo.textChars }))
        if (Number(globalInfo.fileCount) > 0) globalParts.push(t('panel.globalFiles', { n: globalInfo.fileCount }))
        if (globalInfo.compileTestAfterDev === false) globalParts.push(t('panel.compileOff'))
        const globalLine = globalActive
          ? t('panel.globalActive', { detail: globalParts.join(' · ') })
          : t('panel.globalInactive')

        const keyword = String(query || '').trim().toLowerCase()
        const filtered = keyword
          ? entries.filter((entry) =>
              String(entry.name || '').toLowerCase().indexOf(keyword) >= 0 ||
              String(entry.filePath || '').toLowerCase().indexOf(keyword) >= 0 ||
              String(entry.description || '').toLowerCase().indexOf(keyword) >= 0)
          : entries

        const explainWhere = () => {
          setOpen(false)
          flash(t('panel.manageHint'))
        }

        const panel = open
          ? h('div', {
              className: 'daf-panel',
              role: 'dialog',
              'aria-label': t('panel.title'),
            },
            h('div', { className: 'daf-panel-head' },
              h('div', { className: 'daf-panel-titles' },
                h('p', { className: 'daf-panel-title' }, t('panel.title')),
                h('p', { className: 'daf-panel-sub' }, t('panel.sub'))),
              h('button', {
                type: 'button',
                className: 'daf-iconbtn',
                title: t('panel.close'),
                'aria-label': t('panel.close'),
                onClick: () => setOpen(false),
              }, IconClose({ size: 13 }))),
            sessionId === undefined
              ? h('div', { className: 'daf-p-notice err', role: 'alert' }, h('span', { className: 'icon' }, IconAlert({ size: 12 })), h('span', null, t('panel.noSession')))
              : null,
            entries.length >= 3
              ? h('div', { className: 'daf-p-search' },
                  h('span', { className: 'daf-p-search-icon' }, IconSearch({ size: 12 })),
                  h('input', {
                    value: query,
                    placeholder: t('panel.search'),
                    'aria-label': t('panel.search'),
                    onChange: (event) => setQuery(event.target.value),
                  }))
              : null,
            !loaded
              ? h('div', { className: 'daf-p-notice', 'aria-live': 'polite' }, h('span', null, t('panel.reading')))
              : null,
            error !== null
              ? h('div', { className: 'daf-p-notice err', role: 'alert' }, h('span', { className: 'icon' }, IconAlert({ size: 12 })), h('span', null, error))
              : null,
            loaded && entries.length === 0
              ? h('div', { className: 'daf-p-empty' },
                  h('span', { className: 'daf-p-empty-title' }, t('panel.emptyTitle')),
                  h('span', { className: 'daf-p-empty-body' }, t('panel.emptyBody')),
                  h('button', { type: 'button', className: 'daf-link', onClick: explainWhere }, t('panel.emptyAction')))
              : null,
            filtered.length > 0
              ? h('div', { className: 'daf-p-list' },
                  filtered.map((entry) => {
                    const selected = entryIds.includes(entry.id)
                    return h('button', {
                      key: entry.id,
                      type: 'button',
                      className: 'daf-p-item' + (selected ? ' is-selected' : ''),
                      'aria-pressed': selected ? 'true' : 'false',
                      disabled: sessionId === undefined,
                      onClick: () => toggle(entry.id),
                    },
                      h('span', { className: 'daf-p-check', 'aria-hidden': true }, selected ? IconCheck({ size: 11 }) : null),
                      h('span', { className: 'daf-p-body' },
                        h('span', { className: 'daf-p-head' },
                          h('span', { className: 'daf-p-name' }, entry.name),
                          entry.exists === false
                            ? h('span', { className: 'daf-p-warn', title: entry.error || '' }, IconAlert({ size: 11 }), t('panel.unreadable'))
                            : (entry.overflow === true
                                ? h('span', { className: 'daf-p-warn', title: t('panel.overflow') }, IconAlert({ size: 11 }), t('panel.overflow'))
                                : null)),
                        entry.description
                          ? h('span', { className: 'daf-p-desc' }, entry.description)
                          : null,
                        h('span', { className: 'daf-p-path', title: entry.filePath }, entry.filePath)))
                  }))
              : null,
            entries.length > 0 && filtered.length === 0 && keyword !== ''
              ? h('div', { className: 'daf-p-notice' }, h('span', null, t('panel.noMatch', { q: String(query).trim() })))
              : null,
            h('div', { className: 'daf-panel-foot' },
              h('div', { className: 'daf-p-foot-info' },
                h('span', null, activeCount > 0
                  ? t('panel.selected', { n: activeCount })
                  : (globalActive ? t('panel.noneGlobal') : t('panel.none'))),
                h('span', { className: 'daf-p-global' + (globalActive ? ' is-on' : '') }, globalLine)),
              h('button', { type: 'button', className: 'daf-link', onClick: explainWhere }, t('panel.emptyAction'))))
          : null

        return h('div', {
          className: 'daf-root' + (open ? ' is-open' : '') + (busy ? ' is-busy' : ''),
          ref: rootRef,
        },
          h('style', null, BASE_CSS + INPUT_CSS),
          h('button', {
            type: 'button',
            className: 'daf-btn' + (activeCount > 0 || globalActive ? ' is-active' : '') + (busy ? ' is-busy' : ''),
            'aria-haspopup': 'dialog',
            'aria-expanded': open ? 'true' : 'false',
            'aria-busy': busy ? 'true' : 'false',
            title: t('panel.title') + ' · ' + t('panel.sub'),
            onClick: () => setOpen((value) => !value),
          },
            h('span', { className: 'daf-btn-icon' }, busy ? h('span', { className: 'daf-spinner' }) : IconFile({ size: 14 })),
            h('span', { className: 'daf-btn-label' }, label),
            globalActive && activeCount > 0
              ? h('span', { className: 'daf-btn-global' }, t('panel.buttonGlobal'))
              : null,
            activeCount > 1 ? h('span', { className: 'daf-count', 'aria-hidden': true }, String(activeCount)) : null,
            h('span', { className: 'daf-caret' + (open ? ' is-open' : '') }, IconChevronDown({ size: 12 }))),
          panel,
          toast !== null
            ? h('div', { className: 'daf-toast', role: 'status' },
                h('span', { className: 'icon' }, IconAlert({ size: 12 })),
                h('span', null, toast))
            : null)
      }

      // ── 设置页：预配置 agent 文件 ──────────────────────────────────────
      function AgentFilesSettingsPage(props) {
        const t = useTranslator(props, locale)
        const [entries, setEntries] = React.useState(null)
        const [loadError, setLoadError] = React.useState(null)
        const [draft, setDraft] = React.useState(null)
        const [busy, setBusy] = React.useState(false)
        const [message, setMessage] = React.useState(null)
        const [confirmId, setConfirmId] = React.useState(null)
        const [preview, setPreview] = React.useState(null)
        const [probe, setProbe] = React.useState(null)
        const [fieldError, setFieldError] = React.useState(null)
        const [browser, setBrowser] = React.useState(null)
        const [global, setGlobal] = React.useState(null)
        const [globalText, setGlobalText] = React.useState('')
        const [globalTab, setGlobalTab] = React.useState('write')
        const [globalPreviewId, setGlobalPreviewId] = React.useState(null)
        const msgTimerRef = React.useRef(null)
        const confirmTimerRef = React.useRef(null)
        const snapshotRef = React.useRef('')
        const globalFileInputRef = React.useRef(null)
        const globalDirtyRef = React.useRef(false)
        const savedGlobalTextRef = React.useRef('')
        /** 文件浏览器上次停留的目录（不落盘，仅本次页面生命周期内记住）。 */
        const lastDirRef = React.useRef('')

        const showMessage = React.useCallback((value) => {
          if (msgTimerRef.current) { try { msgTimerRef.current() } catch (err) { /* ignore */ } msgTimerRef.current = null }
          setMessage(value)
          if (value !== null && value.kind === 'ok') {
            msgTimerRef.current = ctx.timeout(() => { setMessage(null); msgTimerRef.current = null }, 4000)
          }
        }, [])
        React.useEffect(() => () => {
          if (msgTimerRef.current) { try { msgTimerRef.current() } catch (err) { /* ignore */ } }
          if (confirmTimerRef.current) { try { confirmTimerRef.current() } catch (err) { /* ignore */ } }
        }, [])

        // 删除确认 5 秒后自动收起，避免误点第二下直接删除
        const armConfirm = React.useCallback((entryId) => {
          if (confirmTimerRef.current) { try { confirmTimerRef.current() } catch (err) { /* ignore */ } confirmTimerRef.current = null }
          setConfirmId(entryId)
          confirmTimerRef.current = ctx.timeout(() => { setConfirmId(null); confirmTimerRef.current = null }, 5000)
        }, [])
        const disarmConfirm = React.useCallback(() => {
          if (confirmTimerRef.current) { try { confirmTimerRef.current() } catch (err) { /* ignore */ } confirmTimerRef.current = null }
          setConfirmId(null)
        }, [])

        const applyGlobal = React.useCallback((next) => {
          if (next === null || typeof next !== 'object') return
          setGlobal(next)
          const serverText = typeof next.text === 'string' ? next.text : ''
          savedGlobalTextRef.current = serverText
          // 用户正在编辑编写内容时，后台刷新不覆盖草稿。
          if (!globalDirtyRef.current) setGlobalText(serverText)
        }, [])

        const load = React.useCallback(async () => {
          let ok = true
          try {
            const res = await host.call('listEntries', {})
            if (res && res.ok === true && Array.isArray(res.entries)) {
              setEntries(res.entries)
            } else {
              setEntries([])
              setLoadError((res && res.error) || t('settings.loadFailed'))
              ok = false
            }
          } catch (err) {
            setEntries([])
            setLoadError(String((err && err.message) || err) || t('settings.loadFailed'))
            ok = false
          }
          try {
            const res = await host.call('getGlobal', {})
            if (res && res.ok === true && res.global !== null && typeof res.global === 'object') {
              applyGlobal(res.global)
            } else {
              setLoadError((res && res.error) || t('settings.loadFailed'))
              ok = false
            }
          } catch (err) {
            setLoadError(String((err && err.message) || err) || t('settings.loadFailed'))
            ok = false
          }
          if (ok) setLoadError(null)
          return ok
        }, [t, applyGlobal])

        React.useEffect(() => { load() }, [load])
        React.useEffect(() => {
          const onChange = () => { load() }
          window.addEventListener(CONFIG_EVENT, onChange)
          return () => window.removeEventListener(CONFIG_EVENT, onChange)
        }, [load])

        const blankDraft = () => ({ id: '', name: '', filePath: '', description: '' })

        const startAdd = () => {
          disarmConfirm()
          const next = blankDraft()
          setDraft(next)
          snapshotRef.current = JSON.stringify(next)
          setProbe(null)
          setFieldError(null)
          setMessage(null)
          setBrowser(null)
        }

        const dirty = draft !== null && JSON.stringify(draft) !== snapshotRef.current
        const confirmDiscard = () => {
          if (!dirty) return true
          if (typeof window.confirm !== 'function') return true
          return window.confirm(t('settings.unsaved'))
        }

        const startEdit = (entry) => {
          if (!confirmDiscard()) return
          disarmConfirm()
          const next = {
            id: entry.id,
            name: entry.name,
            filePath: entry.filePath,
            description: entry.description || '',
          }
          setDraft(next)
          snapshotRef.current = JSON.stringify(next)
          setProbe(entry.exists === false
            ? { ok: false, text: entry.error || '' }
            : { ok: true, text: t('settings.pathOk') + ' · ' + formatSize(entry.size) })
          setFieldError(null)
          setMessage(null)
          setBrowser(null)
        }

        const cancelDraft = () => {
          if (!confirmDiscard()) return
          setDraft(null)
          setBrowser(null)
          setProbe(null)
          setFieldError(null)
        }

        const setField = (key) => (event) => {
          const value = event.target.value
          setDraft((current) => (current === null ? current : { ...current, [key]: value }))
          setFieldError(null)
        }

        const inspectPath = async (filePath) => {
          try {
            const res = await host.call('inspectPath', { filePath })
            if (res && res.ok === true) {
              setProbe(res.exists === true
                ? { ok: true, text: t('settings.pathOk') + ' · ' + formatSize(res.size) + (formatTime(res.mtime) ? ' · ' + formatTime(res.mtime) : '') }
                : { ok: false, text: t('settings.pathBad') + '：' + (res.error || '') })
            }
          } catch (err) {
            setProbe({ ok: false, text: String((err && err.message) || err) })
          }
        }

        const checkPath = async () => {
          if (draft === null) return
          const filePath = String(draft.filePath || '').trim()
          if (!filePath) { setFieldError({ field: 'filePath', text: t('settings.errorPath') }); return }
          setBusy(true)
          setProbe(null)
          await inspectPath(filePath)
          setBusy(false)
        }

        // ── 应用内文件浏览器 ──
        const loadDir = async (dirPath, note) => {
          setBrowser({ loading: true, path: dirPath || '', parent: null, crumbs: [], dirs: [], files: [], truncated: false, filter: '', note: note || null, error: null })
          try {
            const res = await host.call('listDirectory', { dirPath: dirPath || '' })
            if (res && res.ok === true) {
              lastDirRef.current = res.path
              setBrowser({
                loading: false,
                path: res.path,
                parent: res.parent,
                crumbs: Array.isArray(res.crumbs) ? res.crumbs : [],
                dirs: Array.isArray(res.dirs) ? res.dirs : [],
                files: Array.isArray(res.files) ? res.files : [],
                truncated: res.truncated === true,
                filter: '',
                note: note || null,
                error: null,
              })
            } else {
              const message = (res && res.error) || t('settings.browseError')
              // 起始目录不可用时退回用户主目录，保证浏览器总能打开
              if (dirPath) { loadDir('', message); return }
              setBrowser((current) => ({ ...(current || {}), loading: false, error: message }))
            }
          } catch (err) {
            setBrowser((current) => ({ ...(current || {}), loading: false, error: String((err && err.message) || err) }))
          }
        }

        /** 「选择文件…」：在应用内直接打开文件列表（DSH 的原生选择器只能选文件夹，故不再强制弹窗）。 */
        const chooseFile = async () => {
          if (draft === null) return
          setFieldError(null)
          const start = parentDirOf(draft.filePath) || lastDirRef.current || ''
          setBusy(true)
          await loadDir(start, null)
          setBusy(false)
        }

        /** 「选择其它文件夹…」：用系统文件夹选择窗口跳转到其它目录（原生能力不可用时保持当前目录）。 */
        const jumpToFolder = async () => {
          setBusy(true)
          try {
            const res = await host.call('pickFolder', { startPath: (browser && browser.path) || lastDirRef.current || '' })
            if (res && res.cancelled === true) return
            const dirPath = res && typeof res.dirPath === 'string' ? res.dirPath : ''
            const note = res && res.unavailable === true
              ? t('settings.pickerUnavailable') + (res.error ? '（' + res.error + '）' : '')
              : null
            await loadDir(dirPath, note)
          } catch (err) {
            const text = String((err && err.message) || err)
            setBrowser((current) => ({ ...(current || {}), note: t('settings.pickerError') + text }))
          } finally {
            setBusy(false)
          }
        }

        const pickBrowserFile = async (file) => {
          setDraft((current) => {
            if (current === null) return current
            const name = String(current.name || '').trim()
            return { ...current, filePath: file.path, name: name ? current.name : file.name }
          })
          setBrowser(null)
          setFieldError(null)
          setBusy(true)
          await inspectPath(file.path)
          setBusy(false)
        }

        const save = async () => {
          if (draft === null) return
          const name = String(draft.name || '').trim()
          const filePath = String(draft.filePath || '').trim()
          if (!filePath) { setFieldError({ field: 'filePath', text: t('settings.errorPath') }); return }
          setBusy(true)
          setFieldError(null)
          try {
            const res = await host.call('saveEntry', {
              entry: { id: draft.id, name, filePath, description: String(draft.description || '') },
            })
            if (!res || res.ok !== true) throw new Error((res && res.error) || t('settings.loadFailed'))
            setDraft(null)
            setBrowser(null)
            setProbe(null)
            await load()
            notifyConfigChanged()
            showMessage({ kind: 'ok', text: t('settings.saved') })
          } catch (err) {
            showMessage({ kind: 'err', text: String((err && err.message) || err) })
          } finally {
            setBusy(false)
          }
        }

        const remove = async (entry) => {
          setBusy(true)
          disarmConfirm()
          try {
            const res = await host.call('deleteEntry', { entryId: entry.id })
            if (!res || res.ok !== true) throw new Error((res && res.error) || t('settings.loadFailed'))
            if (preview !== null && preview.id === entry.id) setPreview(null)
            await load()
            notifyConfigChanged()
            showMessage({ kind: 'ok', text: t('settings.deleted') })
          } catch (err) {
            showMessage({ kind: 'err', text: String((err && err.message) || err) })
          } finally {
            setBusy(false)
          }
        }

        const openPreview = async (entry) => {
          disarmConfirm()
          if (preview !== null && preview.id === entry.id) { setPreview(null); return }
          setPreview({ id: entry.id, loading: true })
          try {
            const res = await host.call('readEntry', { entryId: entry.id })
            if (res && res.ok === true) {
              setPreview({
                id: entry.id,
                loading: false,
                text: res.text,
                chars: res.chars,
                truncated: res.truncated === true,
              })
            } else {
              setPreview({ id: entry.id, loading: false, error: (res && res.error) || t('settings.previewFailed') })
            }
          } catch (err) {
            setPreview({ id: entry.id, loading: false, error: String((err && err.message) || err) })
          }
        }

        // ── 全局 Agent：编写 / 上传文件 / 编译测试开关 ──
        const onGlobalTextChange = (event) => {
          const value = event.target.value
          setGlobalText(value)
          globalDirtyRef.current = value !== savedGlobalTextRef.current
        }

        const resetGlobalText = () => {
          setGlobalText(savedGlobalTextRef.current)
          globalDirtyRef.current = false
        }

        const saveGlobalTextNow = async () => {
          if (busy || global === null) return
          const value = globalText
          if (value.length > MAX_GLOBAL_TEXT_CHARS) {
            showMessage({ kind: 'err', text: t('settings.global.tooLong', { n: value.length, max: MAX_GLOBAL_TEXT_CHARS }) })
            return
          }
          setBusy(true)
          try {
            const res = await host.call('saveGlobalText', { text: value })
            if (!res || res.ok !== true) throw new Error((res && res.error) || t('settings.loadFailed'))
            globalDirtyRef.current = false
            if (res.global) applyGlobal(res.global)
            notifyConfigChanged()
            showMessage({ kind: 'ok', text: t('settings.global.saved') })
          } catch (err) {
            showMessage({ kind: 'err', text: String((err && err.message) || err) })
          } finally {
            setBusy(false)
          }
        }

        const triggerGlobalFilePicker = () => {
          if (busy || global === null) return
          const input = globalFileInputRef.current
          if (input === null) return
          input.value = ''
          input.click()
        }

        const onGlobalFilesPicked = async (event) => {
          const input = event && event.target
          const files = input && input.files ? Array.from(input.files) : []
          if (input) input.value = ''
          if (files.length === 0 || global === null) return
          const currentCount = Array.isArray(global.files) ? global.files.length : 0
          if (currentCount + files.length > MAX_GLOBAL_FILES) {
            showMessage({ kind: 'err', text: t('settings.global.uploadTooMany', { max: MAX_GLOBAL_FILES, current: currentCount }) })
            return
          }
          setBusy(true)
          let uploaded = 0
          let uploadedName = ''
          let firstError = null
          try {
            for (const file of files) {
              const fileName = String(file.name || 'agent.txt')
              if (file.size > MAX_GLOBAL_UPLOAD_MB * 1024 * 1024) {
                if (firstError === null) firstError = t('settings.global.fileTooBigBytes', { name: fileName, max: MAX_GLOBAL_UPLOAD_MB })
                continue
              }
              let content
              try {
                content = await file.text()
              } catch (err) {
                if (firstError === null) firstError = t('settings.global.fileUnreadable', { name: fileName })
                continue
              }
              if (content.includes('\u0000')) {
                if (firstError === null) firstError = t('settings.global.binary', { name: fileName })
                continue
              }
              if (content.length > MAX_GLOBAL_FILE_CHARS) {
                if (firstError === null) {
                  firstError = t('settings.global.fileTooLarge', { name: fileName, max: MAX_GLOBAL_FILE_CHARS, n: content.length })
                }
                continue
              }
              try {
                const res = await host.call('uploadGlobalFile', { name: fileName, content })
                if (!res || res.ok !== true) throw new Error((res && res.error) || t('settings.loadFailed'))
                if (res.global) applyGlobal(res.global)
                uploaded += 1
                uploadedName = fileName
              } catch (err) {
                if (firstError === null) firstError = String((err && err.message) || err)
              }
            }
            if (uploaded > 0) {
              notifyConfigChanged()
              showMessage(uploaded === 1
                ? { kind: 'ok', text: t('settings.global.uploaded', { name: uploadedName }) }
                : { kind: 'ok', text: t('settings.global.uploadedMany', { n: uploaded }) })
            }
            if (firstError !== null) showMessage({ kind: 'err', text: firstError })
          } finally {
            setBusy(false)
          }
        }

        const deleteGlobalFile = async (file) => {
          setBusy(true)
          disarmConfirm()
          try {
            const res = await host.call('removeGlobalFile', { fileId: file.id })
            if (!res || res.ok !== true) throw new Error((res && res.error) || t('settings.loadFailed'))
            if (res.global) applyGlobal(res.global)
            if (globalPreviewId === file.id) setGlobalPreviewId(null)
            notifyConfigChanged()
            showMessage({ kind: 'ok', text: t('settings.global.fileDeleted') })
          } catch (err) {
            showMessage({ kind: 'err', text: String((err && err.message) || err) })
          } finally {
            setBusy(false)
          }
        }

        const toggleCompileTestAfterDev = async () => {
          if (busy || global === null) return
          const enabled = global.compileTestAfterDev !== true
          setBusy(true)
          try {
            const res = await host.call('setCompileTestAfterDev', { enabled })
            if (!res || res.ok !== true) throw new Error((res && res.error) || t('settings.loadFailed'))
            if (res.global) applyGlobal(res.global)
            notifyConfigChanged()
          } catch (err) {
            showMessage({
              kind: 'err',
              text: t('settings.global.switchError', { error: String((err && err.message) || err) }),
            })
          } finally {
            setBusy(false)
          }
        }

        const renderStatus = (entry) => {
          const nodes = []
          if (entry.exists === true) {
            nodes.push(h('div', { key: 'status', className: 'daf-status ok' },
              h('span', { className: 'icon' }, IconCheck({ size: 12 })),
              h('span', null, t('settings.exists')),
              h('span', { className: 'muted' }, '· ' + formatSize(entry.size) + (formatTime(entry.mtime) ? ' · ' + formatTime(entry.mtime) : ''))))
            if (entry.overflow === true) {
              nodes.push(h('div', { key: 'overflow', className: 'daf-warnline' },
                IconAlert({ size: 12 }),
                h('span', null, t('settings.overflow', { n: MAX_FILE_CHARS }))))
            }
          } else {
            nodes.push(h('div', { key: 'status', className: 'daf-status err' },
              h('span', { className: 'icon' }, IconAlert({ size: 12 })),
              h('span', null, t('settings.missing')),
              h('span', { className: 'muted' }, entry.error ? '· ' + entry.error : '')))
          }
          return nodes
        }

        const renderPreview = (entry, showClose) => {
          if (preview === null || preview.id !== entry.id) return null
          let body = null
          let meta = ''
          if (preview.loading === true) {
            body = h('span', { className: 'daf-preview-meta' }, t('panel.reading'))
          } else if (preview.error !== undefined) {
            body = h('span', { className: 'daf-preview-meta' }, preview.error)
          } else {
            const text = typeof preview.text === 'string' ? preview.text : ''
            body = text === ''
              ? h('span', { className: 'daf-preview-meta' }, t('settings.previewEmpty'))
              : h('pre', { className: 'daf-pre' }, text)
            meta = preview.truncated === true
              ? t('settings.previewTruncated', { n: t('settings.chars', { n: preview.chars }) })
              : t('settings.chars', { n: preview.chars })
          }
          return h('div', { className: 'daf-preview' },
            h('div', { className: 'daf-preview-head' },
              h('span', { className: 'daf-preview-title' }, t('settings.previewTitle')),
              h('span', { className: 'daf-preview-meta' }, meta),
              showClose
                ? h('button', {
                    type: 'button',
                    className: 'daf-iconbtn',
                    title: t('panel.close'),
                    'aria-label': t('panel.close'),
                    onClick: () => setPreview(null),
                  }, IconClose({ size: 12 }))
                : null),
            body)
        }

        const renderBrowser = () => {
          if (browser === null) return null
          const filter = String(browser.filter || '').trim().toLowerCase()
          const match = (name) => filter === '' || String(name).toLowerCase().indexOf(filter) >= 0
          const dirs = (browser.dirs || []).filter((dir) => match(dir.name))
          const files = (browser.files || []).filter((file) => match(file.name))
          const rows = []
          for (const dir of dirs) {
            rows.push(h('button', {
              key: 'd:' + dir.path,
              type: 'button',
              className: 'daf-browser-item',
              title: dir.path,
              onClick: () => { loadDir(dir.path, null) },
            },
              h('span', { className: 'icon' }, IconFolder({ size: 13 })),
              h('span', { className: 'daf-browser-name' }, dir.name),
              h('span', { className: 'daf-browser-meta' }, '›')))
          }
          for (const file of files) {
            rows.push(h('button', {
              key: 'f:' + file.path,
              type: 'button',
              className: 'daf-browser-item',
              title: file.path,
              onClick: () => { pickBrowserFile(file) },
            },
              h('span', { className: 'icon' }, IconFile({ size: 13 })),
              h('span', { className: 'daf-browser-name' }, file.name),
              h('span', { className: 'daf-browser-meta' }, formatSize(file.size))))
          }
          return h('div', {
            className: 'daf-browser',
            onKeyDown: (event) => { if (event.key === 'Escape') { event.stopPropagation(); setBrowser(null) } },
          },
            h('div', { className: 'daf-browser-head' },
              h('div', { className: 'daf-crumbs' },
                (browser.crumbs || []).map((crumb, index) => [
                  index > 0 ? h('span', { key: 'sep-' + crumb.path, className: 'daf-crumb-sep' }, '›') : null,
                  h('button', {
                    key: 'crumb-' + crumb.path,
                    type: 'button',
                    className: 'daf-crumb' + (index === browser.crumbs.length - 1 ? ' is-current' : ''),
                    title: crumb.path,
                    onClick: () => { loadDir(crumb.path, null) },
                  }, crumb.name),
                ])),
              h('button', {
                type: 'button',
                className: 'daf-iconbtn',
                title: t('panel.close'),
                'aria-label': t('panel.close'),
                onClick: () => setBrowser(null),
              }, IconClose({ size: 12 }))),
            h('div', { className: 'daf-browser-tools' },
              h('button', {
                type: 'button',
                className: 'daf-button small',
                disabled: browser.loading === true || !browser.parent,
                onClick: () => { if (browser.parent) loadDir(browser.parent, null) },
              }, IconArrowUp({ size: 12 }), h('span', null, t('settings.browseUp'))),
              h('button', {
                type: 'button',
                className: 'daf-button small',
                disabled: busy,
                onClick: jumpToFolder,
              }, IconFolder({ size: 12 }), h('span', null, t('settings.browsePickFolder'))),
              h('input', {
                className: 'daf-input',
                value: browser.filter || '',
                placeholder: t('settings.browseFilter'),
                'aria-label': t('settings.browseFilter'),
                onChange: (event) => setBrowser((current) => (current === null ? current : { ...current, filter: event.target.value })),
              })),
            browser.note !== null
              ? h('div', { className: 'daf-hint' }, browser.note)
              : null,
            browser.error !== null
              ? h('div', { className: 'daf-fielderr', role: 'alert' }, browser.error)
              : null,
            browser.loading === true
              ? h('div', { className: 'daf-browser-empty' }, t('settings.browseLoading'))
              : h('div', { className: 'daf-browser-list' },
                  rows.length === 0
                    ? h('div', { className: 'daf-browser-empty' }, filter === '' ? t('settings.browseEmpty') : t('settings.browseNoMatch'))
                    : rows),
            h('div', { className: 'daf-browser-foot' },
              h('span', { className: 'daf-hint' }, t('settings.browseHint')),
              browser.truncated === true
                ? h('span', { className: 'daf-hint' }, t('settings.browseTruncated'))
                : null))
        }

        // 以下派生值用于「全局 Agent」卡片；草稿文本与服务端文本不同即为未保存。
        const globalFiles = global !== null && Array.isArray(global.files) ? global.files : []
        const globalActive = global !== null && global.active === true
        const globalTextTooLong = globalText.length > MAX_GLOBAL_TEXT_CHARS
        const globalDirty = global !== null && globalText !== (global.text || '')

        const renderGlobalFile = (file) => {
          const open = globalPreviewId === file.id
          const content = typeof file.content === 'string' ? file.content : ''
          const chars = typeof file.chars === 'number' ? file.chars : content.length
          const previewText = content.slice(0, 8000)
          const meta = t('settings.global.fileMeta', {
            size: formatSize(file.size),
            chars,
            time: formatTime(file.uploadedAt),
          })
          const previewMeta = chars > 8000
            ? t('settings.previewTruncated', { n: t('settings.chars', { n: chars }) })
            : t('settings.chars', { n: chars })
          return h('div', { key: file.id, className: 'daf-gfile' },
            h('span', { className: 'daf-gfile-icon' }, IconFile({ size: 14 })),
            h('div', { className: 'daf-gfile-main' },
              h('span', { className: 'daf-gfile-name', title: file.name }, file.name),
              h('span', { className: 'daf-gfile-meta' }, meta),
              open
                ? h('div', { className: 'daf-preview daf-global-preview' },
                    h('div', { className: 'daf-preview-head' },
                      h('span', { className: 'daf-preview-title' }, t('settings.global.previewTitle')),
                      h('span', { className: 'daf-preview-meta' }, previewMeta),
                      h('button', {
                        type: 'button',
                        className: 'daf-iconbtn',
                        title: t('panel.close'),
                        'aria-label': t('panel.close'),
                        onClick: () => setGlobalPreviewId(null),
                      }, IconClose({ size: 12 }))),
                    previewText === ''
                      ? h('span', { className: 'daf-preview-meta' }, t('settings.previewEmpty'))
                      : h('pre', { className: 'daf-pre' }, previewText))
                : null),
            h('div', { className: 'daf-gfile-tools' },
              h('button', {
                type: 'button',
                className: 'daf-button small',
                disabled: busy,
                onClick: () => setGlobalPreviewId(open ? null : file.id),
              }, IconEye({ size: 12 }), h('span', null, t('settings.preview'))),
              confirmId === ('gf:' + file.id)
                ? h('button', {
                    type: 'button',
                    className: 'daf-button small danger is-confirm',
                    disabled: busy,
                    onClick: () => deleteGlobalFile(file),
                  }, IconTrash({ size: 12 }), h('span', null, t('settings.confirmDelete')))
                : h('button', {
                    type: 'button',
                    className: 'daf-button small danger',
                    disabled: busy,
                    onClick: () => armConfirm('gf:' + file.id),
                  }, IconTrash({ size: 12 }), h('span', null, t('settings.delete')))))
        }

        const renderGlobalWrite = () => h('div', { className: 'daf-field', role: 'tabpanel' },
          h('label', { className: 'daf-label', htmlFor: 'daf-global-text' }, t('settings.global.writeLabel')),
          h('textarea', {
            id: 'daf-global-text',
            className: 'daf-textarea daf-global-text',
            value: globalText,
            placeholder: t('settings.global.writePlaceholder'),
            disabled: global === null || busy,
            onChange: onGlobalTextChange,
          }),
          globalTextTooLong
            ? h('div', { className: 'daf-fielderr', role: 'alert' },
                t('settings.global.tooLong', { n: globalText.length, max: MAX_GLOBAL_TEXT_CHARS }))
            : null,
          h('div', { className: 'daf-global-toolbar' },
            h('div', { className: 'daf-global-toolbar-left' },
              h('span', { className: 'daf-counter' + (globalTextTooLong ? ' is-over' : '') },
                t('settings.global.charCount', { n: globalText.length, max: MAX_GLOBAL_TEXT_CHARS })),
              globalDirty
                ? h('span', { className: 'daf-warnline' }, IconAlert({ size: 11 }), h('span', null, t('settings.global.unsaved')))
                : null),
            h('div', { className: 'daf-global-toolbar-right' },
              globalDirty
                ? h('button', {
                    type: 'button',
                    className: 'daf-button small',
                    disabled: busy,
                    onClick: resetGlobalText,
                  }, t('settings.global.reset'))
                : null,
              h('button', {
                type: 'button',
                className: 'daf-button primary',
                disabled: busy || global === null || !globalDirty || globalTextTooLong,
                onClick: saveGlobalTextNow,
              }, busy ? t('settings.global.saving') : t('settings.global.save')))),
          h('p', { className: 'daf-hint' }, t('settings.global.writeHint')))

        const renderGlobalUpload = () => h('div', { className: 'daf-field', role: 'tabpanel' },
          h('div', { className: 'daf-global-toolbar' },
            h('div', { className: 'daf-global-toolbar-left' },
              h('button', {
                type: 'button',
                className: 'daf-button primary',
                disabled: busy || global === null || globalFiles.length >= MAX_GLOBAL_FILES,
                onClick: triggerGlobalFilePicker,
              }, IconUpload({ size: 13 }), h('span', null, t('settings.global.uploadButton'))),
              h('span', { className: 'daf-counter' },
                t('settings.global.summaryFiles', { n: globalFiles.length })))),
          h('input', {
            ref: globalFileInputRef,
            type: 'file',
            className: 'daf-hidden-input',
            multiple: true,
            accept: 'text/*,.md,.markdown,.txt,.json,.yaml,.yml,.toml,.ini,.cfg,.conf,.csv,.tsv,.xml,.log,.rst,.adoc,.mdx',
            tabIndex: -1,
            'aria-hidden': 'true',
            onChange: onGlobalFilesPicked,
          }),
          h('p', { className: 'daf-hint' },
            t('settings.global.uploadHint', {
              file: MAX_GLOBAL_FILE_CHARS,
              count: MAX_GLOBAL_FILES,
              total: MAX_GLOBAL_TOTAL_CHARS,
            })),
          globalFiles.length === 0
            ? h('div', { className: 'daf-browser-empty' }, t('settings.global.uploadEmpty'))
            : h('div', { className: 'daf-filelist' }, globalFiles.map(renderGlobalFile)))

        const renderGlobalSwitch = () => {
          const enabled = global !== null && global.compileTestAfterDev === true
          return h('div', { className: 'daf-global-switch-row' },
            h('div', { className: 'daf-global-switch-copy' },
              h('div', { className: 'daf-global-switch-title' }, t('settings.global.switchTitle')),
              h('div', { className: 'daf-hint' }, t('settings.global.switchDesc')),
              h('div', { className: 'daf-hint' }, t('settings.global.builtinNote'))),
            h('button', {
              type: 'button',
              role: 'switch',
              'aria-checked': enabled ? 'true' : 'false',
              'aria-label': t('settings.global.switchTitle'),
              className: 'daf-switch' + (enabled ? ' is-on' : ''),
              disabled: busy || global === null,
              onClick: toggleCompileTestAfterDev,
            }, h('span', { className: 'daf-knob' })))
        }

        const renderGlobal = () => {
          const summaryParts = []
          if (globalActive) {
            if (Number(global.textChars) > 0) {
              summaryParts.push(t('settings.global.summaryText', { n: global.textChars }))
            }
            if (globalFiles.length > 0) {
              summaryParts.push(t('settings.global.summaryFiles', { n: globalFiles.length }))
            }
            if (global.compileTestAfterDev === false) summaryParts.push(t('panel.compileOff'))
          }
          let summaryText
          if (global === null) {
            summaryText = loadError !== null ? t('settings.global.loadFailed') : t('panel.reading')
          } else {
            summaryText = globalActive
              ? t('settings.global.active', { detail: summaryParts.join(' · ') })
              : t('settings.global.inactive')
          }
          const tab = (key, label) => h('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': globalTab === key ? 'true' : 'false',
            className: 'daf-tab' + (globalTab === key ? ' is-active' : ''),
            onClick: () => setGlobalTab(key),
          }, label)
          return h('div', { className: 'daf-global' },
            h('div', { className: 'daf-global-head' },
              h('span', { className: 'daf-global-icon' }, IconGlobe({ size: 16 })),
              h('div', { className: 'daf-global-main' },
                h('h3', { className: 'daf-global-title' }, t('settings.global.title')),
                h('p', { className: 'daf-global-intro' }, t('settings.global.intro')),
                h('div', { className: 'daf-global-status' + (globalActive ? ' is-on' : '') },
                  h('span', { className: 'icon' }, globalActive ? IconCheck({ size: 12 }) : IconGlobe({ size: 12 })),
                  h('span', null, summaryText)))),
            global === null
              ? null
              : h(React.Fragment, null,
                  h('div', { className: 'daf-tabs', role: 'tablist' },
                    tab('write', t('settings.global.tabWrite')),
                    tab('upload', t('settings.global.tabUpload') + (globalFiles.length > 0 ? ' · ' + globalFiles.length : ''))),
                  globalTab === 'write' ? renderGlobalWrite() : renderGlobalUpload(),
                  renderGlobalSwitch()))
        }

        const renderDraft = () => h('div', { className: 'daf-card' },
          h('div', { className: 'daf-form' },
            h('div', { className: 'daf-field' },
              h('label', { className: 'daf-label', htmlFor: 'daf-name' }, t('settings.name')),
              h('input', {
                id: 'daf-name',
                className: 'daf-input',
                value: draft.name,
                placeholder: t('settings.namePlaceholder'),
                onChange: setField('name'),
              }),
              fieldError !== null && fieldError.field === 'name'
                ? h('span', { className: 'daf-fielderr' }, fieldError.text)
                : null),
            h('div', { className: 'daf-field' },
              h('label', { className: 'daf-label', htmlFor: 'daf-path' }, t('settings.path')),
              h('div', { className: 'daf-row' },
                h('input', {
                  id: 'daf-path',
                  className: 'daf-input mono',
                  value: draft.filePath,
                  placeholder: t('settings.pathPlaceholder'),
                  onChange: setField('filePath'),
                  onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); checkPath() } },
                }),
                h('button', {
                  type: 'button',
                  className: 'daf-button primary',
                  disabled: busy,
                  onClick: chooseFile,
                }, IconFolder({ size: 13 }), h('span', null, t('settings.chooseFile'))),
                h('button', {
                  type: 'button',
                  className: 'daf-button',
                  disabled: busy,
                  onClick: checkPath,
                }, busy ? t('settings.checking') : t('settings.checkPath'))),
              fieldError !== null && fieldError.field === 'filePath'
                ? h('span', { className: 'daf-fielderr' }, fieldError.text)
                : null,
              probe !== null
                ? h('div', { className: 'daf-status ' + (probe.ok === true ? 'ok' : 'err') },
                    h('span', { className: 'icon' }, probe.ok === true ? IconCheck({ size: 12 }) : IconAlert({ size: 12 })),
                    h('span', null, probe.text))
                : null,
              browser !== null ? renderBrowser() : null,
              h('p', { className: 'daf-hint' }, t('settings.pathHint')),
              h('p', { className: 'daf-hint' }, t('settings.limits', { file: MAX_FILE_CHARS, total: MAX_TOTAL_CHARS }))),
            h('div', { className: 'daf-field' },
              h('label', { className: 'daf-label', htmlFor: 'daf-desc' }, t('settings.description')),
              h('textarea', {
                id: 'daf-desc',
                className: 'daf-textarea',
                value: draft.description,
                placeholder: t('settings.descriptionPlaceholder'),
                onChange: setField('description'),
              })),
            h('div', { className: 'daf-form-foot' },
              h('button', { type: 'button', className: 'daf-button primary', disabled: busy, onClick: save },
                busy ? t('settings.saving') : t('settings.save')),
              h('button', { type: 'button', className: 'daf-button', disabled: busy, onClick: cancelDraft }, t('settings.cancel')))))

        const renderEntry = (entry) => h('div', { key: entry.id, className: 'daf-card' },
          h('div', { className: 'daf-card-head' },
            h('span', { className: 'daf-card-icon' }, IconFile({ size: 15 })),
            h('div', { className: 'daf-card-main' },
              h('span', { className: 'daf-card-title' }, entry.name),
              h('span', { className: 'daf-card-path' }, entry.filePath),
              entry.description ? h('span', { className: 'daf-card-desc' }, entry.description) : null,
              renderStatus(entry)),
            h('div', { className: 'daf-card-tools' },
              h('button', { type: 'button', className: 'daf-button small', onClick: () => openPreview(entry) },
                IconEye({ size: 12 }),
                h('span', null, t('settings.preview'))),
              h('button', {
                type: 'button',
                className: 'daf-button small',
                disabled: busy || (draft !== null && draft.id !== entry.id),
                onClick: () => startEdit(entry),
              },
                IconEdit({ size: 12 }),
                h('span', null, t('settings.edit'))),
              confirmId === entry.id
                ? h('button', {
                    type: 'button',
                    className: 'daf-button small danger is-confirm',
                    disabled: busy || draft !== null,
                    onClick: () => remove(entry),
                  },
                    IconTrash({ size: 12 }),
                    h('span', null, t('settings.confirmDelete')))
                : h('button', {
                    type: 'button',
                    className: 'daf-button small danger',
                    disabled: busy || draft !== null,
                    onClick: () => armConfirm(entry.id),
                  },
                    IconTrash({ size: 12 }),
                    h('span', null, t('settings.delete'))))),
          renderPreview(entry, true))

        const list = entries === null
          ? h('div', { className: 'daf-p' }, t('panel.reading'))
          : entries.length === 0
            ? h('div', { className: 'daf-empty' },
                h('span', { className: 'daf-card-title' }, t('settings.emptyTitle')),
                h('span', { className: 'daf-p' }, t('settings.emptyBody')))
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, entries.map(renderEntry))

        return h('div', {
          className: 'daf-settings',
          onKeyDown: (event) => {
            if (event.key === 'Escape' && browser !== null) { event.stopPropagation(); setBrowser(null) }
          },
        },
          h('style', null, BASE_CSS + SETTINGS_CSS),
          h('div', { className: 'daf-head' },
            h('div', { className: 'daf-head-text' },
              h('h2', { className: 'daf-h2' }, t('settings.title')),
              h('p', { className: 'daf-p' }, t('settings.intro')),
              h('p', { className: 'daf-hint' }, t('settings.storage'))),
            h('div', { className: 'daf-actions' },
              h('button', {
                type: 'button',
                className: 'daf-button',
                disabled: busy,
                onClick: async () => {
                  const ok = await load()
                  showMessage(ok
                    ? { kind: 'ok', text: t('settings.refreshed') }
                    : { kind: 'err', text: t('settings.refreshFailed') })
                },
              }, IconRefresh({ size: 12 }), h('span', null, t('settings.refresh'))),
              h('button', {
                type: 'button',
                className: 'daf-button primary',
                disabled: busy || draft !== null,
                onClick: startAdd,
              },
                IconPlus({ size: 12 }),
                h('span', null, t('settings.add'))))),
          loadError !== null
            ? h('div', { className: 'daf-notice err', role: 'alert' }, h('span', { className: 'icon' }, IconAlert({ size: 13 })), h('span', null, loadError))
            : null,
          message !== null
            ? h('div', { className: 'daf-notice ' + (message.kind === 'ok' ? 'ok' : 'err'), role: 'status' },
                h('span', { className: 'icon' }, message.kind === 'ok' ? IconCheck({ size: 13 }) : IconAlert({ size: 13 })),
                h('span', null, message.text))
            : null,
          renderGlobal(),
          draft !== null ? renderDraft() : null,
          list)
      }

      // ── 槽位注册 ───────────────────────────────────────────────────────
      slots.inject('conversation.input.left', () => slots.register(
        {
          name: 'conversation.input.left',
          id: 'dsh-agent-files',
          order: 88,
          label: () => translate('nav.label'),
          locale: LOCALE_NS,
        },
        (props) => h(AgentFilesControl, props),
      ))

      slots.inject('settings.section', () => slots.register(
        {
          name: 'settings.section',
          id: SECTION_ID,
          order: 26,
          label: () => translate('nav.label'),
          locale: LOCALE_NS,
        },
        (props) => h(AgentFilesSettingsPage, props),
      ))
    }

    // DSH 0.4 起 timer 服务键迁移为 std:timer；ctx.timeout 等 helper 仍需声明注入该服务。
    return { inject: ['remote', 'std:timer'], apply }
  },
})
