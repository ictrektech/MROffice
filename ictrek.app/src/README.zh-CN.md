# MROffice __APP_VERSION__

在 VOS 应用菜单打开 **文档编辑**。顶部语言菜单默认跟随 VOS，也可以固定选择编辑器支持的语言。新建文档、表格或演示文稿，或打开本机文件。点击**保存**把编辑结果写入当前 VOS 账号的应用存储。通过**我的文档**重新打开、下载或删除文档。已有文档被另一个窗口或 MCP 更新时，重新打开后再继续编辑。

打开 Word 文档时，点击**打开本地文件…**选择 `.docx`，也可以把文件拖进编辑器。导入在当前浏览器完成，正文、标题、列表、普通表格和常见内嵌图片可编辑。导入结果保存为 `.mrdoc` 副本，原 Word 文件保留，复杂版式可能有差异。原文件最大 20 MiB，图片或正文过多时也可能超过导入容量。遇到损坏、加密或无法读取的文件时，请先在 Word 中打开并另存为标准 `.docx`。这是浏览器本地导入功能，现有个人文档和公共文件 API 继续接收导入后的 `.mrdoc`。

点击**公共文件**，选择有权限的 VOS 公共目录，进入子目录并打开文件。VOS 决定目录列表和访问权限。只有只读权限时可下载副本，有读写权限时可编辑并**保存**回原文件。公共文件支持 UTF-8 编码的 `.mrdoc`、`.mrsheet`、`.mrslides`（含 `.json` 变体）、`.md`、`.markdown` 和 `.txt` 文件。文件和编码后的保存请求上限为 2 MiB。需要目录授权或文件下载权限时，请联系 VOS 管理员。

新建或打开文档后，点击顶部的**保存到公共目录…**，选择一个有读写权限的目录和子目录，填写带原扩展名的文件名后点击**保存**。同名文件会提示改名。保存后打开新建的公共文件。个人文档仍通过**我的文档**管理。

打开同一公共文件的用户可看到彼此尚未保存的修改。编辑人状态约每 2.5 秒更新，断开约 15 秒后退出列表。实况修改通常约 1 秒内送达，受网络和文件大小影响。对不同位置的修改会自动合并；遇到重叠冲突，系统保留你看到的副本，可下载后重新打开再合并。共同草稿存储在 MROffice 的应用存储中，点击**保存**才将合并后的正文写回原文件。通过其他应用或 SMB 修改时，请与当前编辑人协调。

在编辑器中点击**专利与软著**以进行交底书、申请文件、审查答复、专利全流程和软件著作权写作。写作服务随应用一同安装。在侧栏选择 V-Scheduler 提供的模型和写作流程，上传材料并提交写作要求。软著可上传源码 ZIP。草稿可在当前文档编辑器打开；保存会同步回写作项目。生成的附件可从侧栏下载。

在应用顶部点击**帮助与 API**查看文件存储请求和 MCP 工具。MR Office 开源编辑器由 [MR Office](https://mroffice.ai) 提供。

## API 参考

以 VOS 门户为源站，基路径为 `/app/com.ictrek.mroffice`。文档和写作请求均需携带 `Authorization: Bearer <token>`。应用客户端 ID 为 `com.ictrek.mroffice`，通过 OAuth2 授权码和 S256 PKCE 取得令牌。请求仅能访问当前 VOS 用户的项目。

| 方法与路径 | 输入与返回 |
| --- | --- |
| GET `/api/projects` | 返回按最近修改时间倒序的 `projects`。每项包括文档 `id`、文件名 `name`、整数版本号 `revision`、UTC 时间 `updatedAt`、字节数 `size`。没有文档时返回空数组。 |
| POST `/api/projects` | 请求体为文件字节，最大 20 MiB。在 `X-File-Name` 中传百分号编码、含扩展名的文件名。成功返回 201 及 `id`、`name`、`revision`。 |
| PUT `/api/projects/{id}` | 同 POST，并须在 `If-Match` 中传当前正整数版本号。成功返回新版本号。收到 409 时，请重新打开文档。 |
| GET `/api/projects/{id}/download` | 以附件返回原始字节，含 `Content-Disposition`、`X-File-Name`、`X-Project-Revision`。 |
| DELETE `/api/projects/{id}` | 永久删除文档及全部版本，返回 `{id}`。 |
| GET `/writing/models` | 返回 V-Scheduler 对话模型 `{source,models:[{id,name}],selected}`。 |
| PUT `/writing/model` | 传 JSON `{model}`，值为当前用户可见的模型 ID，返回 `{selected}`。 |
| GET / POST `/writing/sessions` | GET 返回 `{sessions:[{id,title,skill}]}`，POST 传 `{title,skill}` 创建。流程可选 `patent-disclosure`、`patent-application`、`patent-oa`、`patent-docket`、`software-copyright`。 |
| DELETE `/writing/sessions/{id}` | 删除写作项目、材料及产物，返回 `{deleted}`。 |
| GET / PUT `/writing/sessions/{id}/draft` | GET 返回 `{title,blocks:[{anchor,heading,text}],chars,updated_at}`。PUT 传 `{markdown,updated_at}`，沿用 GET 的确切时间戳，返回修订后草稿。收到 409 时，请重新打开草稿。 |
| POST `/writing/sessions/{id}/materials?name={filename}` | 请求体为文件原始字节，普通文件最大 50 MiB，ZIP 最大 200 MiB。返回 `{name,size}`，有效 ZIP 另返回解包项目统计。 |
| POST `/writing/sessions/{id}/chat` | 传 JSON 非空 `prompt`，可传 `language`、`resume`（默认 true）、`anchor`、`selection`。返回 SSE。最终事件为包含正文的 `done`，或含失败原因的 `error`，随后为 `[DONE]`。 |
| POST `/writing/sessions/{id}/stop` | 停止运行中的回合，返回 `{stopped}`。 |
| GET `/writing/sessions/{id}/files` | 返回项目产物 `{files:[{path,size,mtime}]}`。 |
| GET `/writing/sessions/{id}/files/outputs/{path}` | 下载指定产物。路径各段需分别进行百分号编码。 |
| POST `/writing/sessions/{id}/rebuild-final` | 从完整软著草稿重建正式材料，再从项目产物列表取文件。 |

模型列表为空时，请确认 V-Scheduler 已启用当前用户可用的对话模型。写作请求断开后，重新打开项目检查最新草稿，再决定是否重试。令牌无效时返回 401，资源不可访问时返回 404，版本冲突返回 409，文件过大返回 413，依赖服务异常返回 502 或 503。

MCP 支持通过同一基路径下的 `/mcp` 使用 Streamable HTTP，也可从 VOS 应用网络访问 `http://mroffice:3410/mcp`。初始化后携带返回的 `Mcp-Session-Id` 和协商的 `MCP-Protocol-Version`。用 `tools/list` 获取完整参数。核心工具可新建、打开、列出、读取、替换及导出当前用户的文档。VOS 实例支持导出原生文件、Markdown 及 CSV。v-harness 使用 `mroffice` 技能，按当前租户授权调用。

### 公共文件 API

携带同一 VOS 应用令牌。每次请求均由 VOS 检查公共目录权限，保存要求读写权限，读取按平台策略要求文件下载权限。除目录列表外，请提供该列表返回的 `directory` ID 和 URL 编码的相对 `path`。目录根的 `path` 为空，文件和状态接口须指定文件路径。拒绝宿主机绝对路径、空路径段、上级目录、控制字符和反斜杠。

| 方法与路径 | 输入与成功返回 |
| --- | --- |
| GET `/api/shared` | 返回最多 1,000 个可访问目录 `{directories:[{id,name,writable}]}`。ID 和名称为字符串，写权限为布尔值，没有目录时返回空数组。 |
| GET `/api/shared/entries` | 返回目录项 `{entries:[{name,folder,size}]}`。名称为不含路径的文件名，`folder` 为布尔值，`size` 为字节。不支持的文件会省略，没有目录项时返回空数组。 |
| GET `/api/shared/file` | 以 `application/octet-stream` 返回 UTF-8 原始字节。响应头 `X-File-Revision` 为小写 SHA-256 摘要，`X-File-Writable` 为 `true` 或 `false`。 |
| POST `/api/shared/file` | 在有读写权限的公共目录中创建新文件。`path` 含文件名和扩展名，单个文件名最长 255 字节。请求体为 UTF-8 原始字节，最大 2 MiB。返回 201 和 `{revision}`。同名返回 409。 |
| GET `/api/shared/live` | 读写权限用户读取共享草稿。可传上次的 `version` 与 `fileRevision`，两者均未变化时返回 204。初次请求可省略两项。返回 `{version,fileRevision,content}`，两个版本字段为 SHA-256 小写十六进制，`content` 为 UTF-8 文本字符串。 |
| PUT `/api/shared/live` | 在 `If-Match` 传 GET 返回的 `version` 并发送编辑后的 UTF-8 原始字节，最大 2 MiB。返回与 GET 相同的合并草稿。源版本过期或修改重叠时返回 409。 |
| PUT `/api/shared/file` | 请求体为 `application/octet-stream` 的 UTF-8 字节。在 `If-Match` 传入上次取得的 `X-File-Revision`。共同编辑时在 `X-Live-Version` 放草稿版本号，`If-Match` 使用 `fileRevision`，字节须与草稿一致。成功返回 `{revision}`，版本过期时返回 409。 |
| POST `/api/shared/presence` | 发送不超过 256 字节的 JSON `{session,state}`。`session` 为客户端生成的 UUID，或 8–64 个 ASCII 字母、数字和连字符。`state` 为 `open`（已打开）、`editing`（有未保存改动）或 `closed`（已关闭）。每约 2.5 秒刷新，退出时发送 `closed`。返回 `{people:[{name,state}],revision,writable}`。每个其他用户只显示一次，名称取 VOS 显示名，状态为 `open` 或 `editing`，只读用户显示为 `open`。`revision` 为当前会话中最近保存的摘要或 null，`writable` 为布尔值。状态约 15 秒过期。 |

示例请求为 `curl -H "Authorization: Bearer $VOS_ACCESS_TOKEN" "https://<vos-host>/app/com.ictrek.mroffice/api/shared/file?directory=<directory-id>&path=Team%2FNotes.mrdoc"`。错误返回 JSON `{error}`。400 表示路径、ID、版本号或状态请求无效，401 需重新登录，403 表示无权限或目录只读，404 表示公共文件不存在，405 表示方法或路径不受支持，409 表示文件已有新版本，413 表示文件或请求过大，415 表示格式或编码不支持，500 或 502 表示服务响应异常或文件操作被平台拒绝，503 表示 VOS 服务暂不可用。保存失败时先保留工作副本，再检查当前文件后重试。
