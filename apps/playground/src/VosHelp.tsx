export function VosHelp({ zh }: { zh: boolean }) {
  return <section className="pg-projects">
    <h2>{zh ? "帮助与 API" : "Help & API"}</h2>
    <p>{zh
      ? "从 VOS 应用菜单进入文档编辑。顶部语言菜单可跟随 VOS 或固定语言。保存后可在「我的文档」重新打开、下载或删除。"
      : "Open Editors from the VOS app menu. Follow VOS or pin a language in the top menu. Reopen, download, or delete saved files from My documents."}</p>
    <p>{zh
      ? "在「专利与软著」中可上传材料、生成或修订草稿。在写作侧栏选择当前账号可使用的 V-Scheduler 模型。"
      : "Upload materials and generate or revise drafts in Patents & copyright. Choose an available V-Scheduler model in the drafting panel."}</p>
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
    <h3>MCP</h3>
    <p><code>/app/com.ictrek.mroffice/mcp</code> · <code>http://mroffice:3410/mcp</code></p>
    <p>{zh
      ? "使用 Streamable HTTP，携带同一 VOS Bearer 令牌。初始化后带上响应中的 Mcp-Session-Id 和协商的 MCP-Protocol-Version。通过 tools/list 获取当前工具的完整输入结构。v-harness 可使用 mroffice 技能通过租户套接字调用。"
      : "Use Streamable HTTP with the same VOS bearer token. After initialization, send the returned Mcp-Session-Id and negotiated MCP-Protocol-Version. Read the current tool schemas with tools/list. In v-harness, the mroffice skill calls MCP through the tenant socket."}</p>
    <p>{zh ? "写作 API 在本应用的 /writing 路径下。" : "The drafting API is under this app’s /writing path."}</p>
  </section>;
}
