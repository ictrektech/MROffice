export function VosHelp({ zh }: { zh: boolean }) {
  return <section className="pg-projects">
    <h2>{zh ? "帮助与 API" : "Help & API"}</h2>
    <p>{zh
      ? "从 VOS 应用菜单进入文档编辑。顶部语言菜单可跟随 VOS 或固定语言。保存后可在「我的文档」重新打开、下载或删除。"
      : "Open Editors from the VOS app menu. Follow VOS or pin a language in the top menu. Reopen, download, or delete saved files from My documents."}</p>
    <p>{zh
      ? "在「专利与软著」中可上传材料、生成或修订草稿。在写作侧栏选择当前账号可使用的 V-Scheduler 模型。"
      : "Upload materials and generate or revise drafts in Patents & copyright. Choose an available V-Scheduler model in the drafting panel."}</p>
    <p>{zh
      ? "在「打开本地文件…」选择 Word .docx，或拖入编辑器。文件在浏览器内导入并可保存为 .mrdoc 副本，复杂版式可能有差异。输入上限为 20 MiB，导入后的内容也受大小限制。现有 API 继续处理导入后的 .mrdoc。"
      : "Select a Word .docx with Open… or drop it into the editor. The browser imports it into an editable .mrdoc copy. Complex layouts may differ. The input limit is 20 MiB and an output size limit also applies. Existing APIs work with the imported .mrdoc."}</p>
    <h3>{zh ? "文档存储 API" : "Document storage API"}</h3>
    <p><code>/app/com.ictrek.mroffice/api/projects</code></p>
    <p>{zh
      ? "每次请求带 Authorization: Bearer <VOS OAuth access token>。在 VOS iframe 通过 com.ictrek.mroffice 的 OAuth2 授权码与 PKCE 流程取得访问令牌。当前 VOS 用户只能访问自己的文档。"
      : "Send Authorization: Bearer <VOS OAuth access token> on each request. In the VOS iframe, obtain the token via OAuth2 authorization code and PKCE for com.ictrek.mroffice. Each user can only access their own documents."}</p>
    <ul>
      <li><code>GET /</code> → <code>{'{projects:[{id,name,revision,updatedAt,size}]}'}</code>. {zh ? "更新时间为 UTC，大小为字节；无结果时为空数组。" : "UTC timestamps, byte sizes, and an empty array when no projects exist."}</li>
      <li><code>POST /</code> → <code>201 {'{id,name,revision}'}</code>. {zh ? "请求体为文件字节（最大 20 MiB）。X-File-Name 为百分号编码的文件名，须包含扩展名。" : "Send raw file bytes (20 MiB maximum) and a percent-encoded X-File-Name with an extension."}</li>
      <li><code>PUT /{'{id}'}</code> → <code>200 {'{id,name,revision}'}</code>. {zh ? "与 POST 相同，并在 If-Match 中传当前版本号；版本冲突返回 409。" : "Same as POST plus the current integer revision in If-Match. A revision conflict returns 409."}</li>
      <li><code>GET /{'{id}'}/download</code> → <code>200 application/octet-stream</code>. {zh ? "原始字节和附件文件名。" : "Original bytes and attachment filename."}</li>
      <li><code>DELETE /{'{id}'}</code> → <code>200 {'{id}'}</code>. {zh ? "永久删除该文档的所有版本。" : "Permanently deletes all revisions."}</li>
    </ul>
    <p><code>{'curl -H "Authorization: Bearer $VOS_ACCESS_TOKEN" https://<vos-host>/app/com.ictrek.mroffice/api/projects'}</code></p>
    <p>{zh ? "错误返回 JSON {error}。400 参数错误，401 需重新登录，404 文档不存在，405 请求方法不支持，409 请重新打开文档，413 文件太大，503 VOS 身份服务暂不可用。" : "Errors return JSON {error}. 400 Invalid parameters, 401 Sign in again, 404 Project missing, 405 Unsupported method, 409 Reopen the project, 413 File too large, 503 VOS identity service unavailable."}</p>
    <h3>{zh ? "公共文件与编辑状态" : "Public files and editing status"}</h3>
    <p>{zh
      ? "点击公共文件，选择 VOS 已授权的目录。只读目录可下载副本，读写目录可打开并保存。支持 UTF-8 的 .mrdoc、.mrsheet、.mrslides（及其 .json 变体）、.md、.markdown、.txt，文件和编码后的保存请求不超过 2 MiB。"
      : "Open Public files and select a directory you can access in VOS. Download from read-only directories, or open and save with read/write access. Supports UTF-8 .mrdoc, .mrsheet, .mrslides (including their .json variants), .md, .markdown, and .txt. Files and encoded save requests are limited to 2 MiB."}</p>
    <p>{zh
      ? "用「保存到公共目录…」选择目录和文件名来创建新公共文件。同一文件的未保存修改会实时同步，其他编辑人约每 2.5 秒刷新。重叠冲突时先下载当前副本，再重新打开。点击保存才会写回原文件。"
      : "Use Save to public directory… to create a public file. Unsaved changes are synchronized live and editing status refreshes about every 2.5 seconds. If edits overlap, download your copy and reopen the shared file. Save writes to the original file."}</p>
    <p><code>/app/com.ictrek.mroffice/api/shared</code>. {zh
      ? "使用同一应用 Bearer 令牌。除目录列表外，传目录 id 为 directory，以及 URL 编码的相对 path；目录根路径为空。"
      : "Use the same app bearer token. Except for the directory list, pass the directory id as directory and the URL-encoded relative path. Use an empty path for the directory root."}</p>
    <ul>
      <li><code>GET /</code> → <code>{"{directories:[{id,name,writable}]}"}</code>. {zh ? "最多 1,000 个已授权目录。" : "Up to 1,000 authorized directories."}</li>
      <li><code>GET /entries</code> → <code>{"{entries:[{name,folder,size}]}"}</code>. {zh ? "名称、是否为文件夹、字节数。" : "Name, whether it is a folder, and size in bytes."}</li>
      <li><code>GET /file</code> → <code>application/octet-stream</code>. {zh ? "原始字节，X-File-Revision 为 SHA-256，X-File-Writable 为 true/false。" : "Original bytes, X-File-Revision is SHA-256, X-File-Writable is true/false."}</li>
      <li><code>POST /file</code> → <code>{"201 {revision}"}</code>. {zh ? "在有写权限的目录中新建文件，传含扩展名的路径和 UTF-8 字节。同名返回 409。" : "Create a file in a writable directory using a path with an extension and UTF-8 bytes. An existing name returns 409."}</li>
      <li><code>GET /live</code> → <code>{"{version,fileRevision,content}"}</code>. {zh ? "读取实时草稿。查询参数 version、fileRevision 未变化时返回 204。" : "Read the live draft. Optional version and fileRevision query values return 204 when both are unchanged."}</li>
      <li><code>PUT /live</code> → <code>{"{version,fileRevision,content}"}</code>. {zh ? "传 UTF-8 字节和 If-Match 草稿版本。重叠冲突或草稿基线失效时返回 409。" : "Send UTF-8 bytes and the draft version in If-Match. Overlapping edits and expired bases return 409."}</li>
      <li><code>PUT /file</code> → <code>{"{revision}"}</code>. {zh ? "传 UTF-8 字节及 If-Match 中的文件版本；保存共同草稿时带 X-Live-Version。" : "Requires write access. Send UTF-8 bytes, the file version in If-Match, and X-Live-Version when saving a live draft."}</li>
      <li><code>POST /presence</code> → <code>{"{people:[{name,state}],revision,writable}"}</code>. {zh ? "JSON {session,state} 不超过 256 字节。session 为 UUID 或 8–64 位字母、数字、连字符。state 为 open、editing 或 closed。约 2.5 秒轮询，15 秒过期。返回其他用户的 open/editing、最近摘要或 null、当前写权限。" : "Send JSON {session,state} up to 256 bytes. Use a UUID or 8–64 letters, digits, and hyphens for session. State is open, editing, or closed. Poll every 2.5 seconds; presence expires after 15 seconds. Returns other users as open/editing, the latest digest or null, and current write access."}</li>
    </ul>
    <p><code>{'curl -H "Authorization: Bearer $VOS_ACCESS_TOKEN" "https://<vos-host>/app/com.ictrek.mroffice/api/shared/file?directory=<id>&path=Notes.mrdoc"'}</code></p>
    <p>{zh ? "错误返回 {error}。400 参数无效，401 需登录，403 无权限，404 文件不存在，405 方法不支持，409 文件有新版本，413 过大，415 格式或编码不支持，500/502 服务异常，503 VOS 暂不可用。" : "Errors return {error}. 400 invalid input, 401 sign in, 403 forbidden, 404 file missing, 405 unsupported method, 409 newer revision, 413 too large, 415 unsupported format or encoding, 500/502 service error, 503 VOS unavailable."}</p>
    <h3>MCP</h3>
    <p><code>/app/com.ictrek.mroffice/mcp</code> · <code>http://mroffice:3410/mcp</code></p>
    <p>{zh
      ? "使用 Streamable HTTP，携带同一 VOS Bearer 令牌。初始化后带上响应中的 Mcp-Session-Id 和协商的 MCP-Protocol-Version。通过 tools/list 获取当前工具的完整输入结构。v-harness 可使用 mroffice 技能通过租户套接字调用。"
      : "Use Streamable HTTP with the same VOS bearer token. After initialization, send the returned Mcp-Session-Id and negotiated MCP-Protocol-Version. Read the current tool schemas with tools/list. In v-harness, the mroffice skill calls MCP through the tenant socket."}</p>
    <p>{zh ? "写作 API 在本应用的 /writing 路径下。" : "The drafting API is under this app’s /writing path."}</p>
  </section>;
}
