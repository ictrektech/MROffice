# V-Office Editors __APP_VERSION__

在 VOS 应用菜单打开 **文档编辑**。顶部语言菜单默认跟随 VOS，也可以固定选择编辑器支持的语言。新建文档、表格或演示文稿，或打开本机文件。点击**保存**把编辑结果写入当前 VOS 账号的应用存储。通过**我的文档**重新打开、下载或删除文档。已有文档被另一个窗口或 MCP 更新时，重新打开后再继续编辑。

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
