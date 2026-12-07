# MROffice __APP_VERSION__

Open **Editors** from the VOS app menu. The language menu follows VOS by default and lets you pin an editor language. Create a document, spreadsheet, or presentation, or open a local file. Select **Save** to store your work under your VOS account. Open, download, or delete saved files from **My documents**. If another tab or MCP updates an open document, reopen it before you continue editing.

Use **Open…** to select a local Word `.docx` file or drop it into the editor. Import runs in your browser and brings in editable text, headings, lists, simple tables and common embedded pictures. Save the result as a `.mrdoc` copy. The original Word file is preserved and complex layouts can differ. The input file limit is 20 MiB and documents with many pictures or unusually long content may exceed the import budget. For damaged, encrypted or unreadable files, open the file in Word and save a standard `.docx` copy. Import is browser-local. The existing personal and public file APIs accept the resulting `.mrdoc`.

Open **Public files**, select a VOS public directory, browse subfolders, and open a file. VOS controls the list and access. With read-only access, download a copy. With read/write access, edit and **Save** to the same file. Shared editing supports UTF-8 `.mrdoc`, `.mrsheet`, `.mrslides` (including the `.json` variants), `.md`, `.markdown`, and `.txt` files. Files and the encoded save request are limited to 2 MiB. Ask your VOS administrator for directory access or the file download permission if needed.

After creating or opening a document, use **Save to public directory…** in the toolbar. Choose a writable directory and subfolder, enter a file name with the original extension, and click **Save**. If the name is in use, choose another. MROffice opens the new public copy. Manage private files through **My documents**.

People working on the same public file can see one another's unsaved edits. The editor list refreshes about every 2.5 seconds and disconnected users drop off after about 15 seconds. Edits usually arrive within about one second, depending on connection and file size. Independent changes merge automatically. If edits overlap, keep the current copy by downloading it before reopening the shared file and reconciling the edits. MROffice keeps the shared draft in its app storage. Select **Save** to write the merged content back to the original file. Coordinate with the other editors when changing that file through another app or SMB.

Select **Patents & copyright** in the editor for invention disclosures, application documents, office action responses, the full patent workflow, or software copyright. The drafting service ships with the app. Choose a model available through V-Scheduler and a workflow, upload supporting material, and enter instructions. For software copyright, you can upload a ZIP of source files. Open the draft in the current editor and save to update the drafting project. Download generated attachments from the drafting panel.

Select **Help & API** in the editor for storage requests and MCP tools. Open-source editors by [MR Office](https://mroffice.ai).

## API reference

Use the same-device VOS origin and the base path `/app/com.ictrek.mroffice`. All document and writing requests require a VOS OAuth access token in `Authorization: Bearer <token>`. Use OAuth2 authorization code with S256 PKCE and client ID `com.ictrek.mroffice`. Results are private to the authenticated VOS account.

| Method and path | Contract |
| --- | --- |
| GET `/api/projects` | Returns `projects`, newest modified first. Each item has document `id`, file `name`, integer `revision`, UTC `updatedAt`, and byte `size`. No saved documents returns an empty array. |
| POST `/api/projects` | Create from raw bytes, up to 20 MiB. Send the percent-encoded filename including extension in `X-File-Name`. Returns 201 with `id`, `name`, and `revision`. |
| PUT `/api/projects/{id}` | Replace the document using the same upload fields and the current positive integer revision in `If-Match`. Returns the new revision. On 409, reopen the document before saving again. |
| GET `/api/projects/{id}/download` | Returns original bytes as an attachment with `Content-Disposition`, `X-File-Name` and `X-Project-Revision`. |
| DELETE `/api/projects/{id}` | Permanently removes the document and all saved revisions. Returns its `id`. |
| GET `/writing/models` | Returns V-Scheduler chat models as `{source, models:[{id,name}], selected}`. |
| PUT `/writing/model` | Send JSON `{model}` using a visible model ID. Returns `{selected}`. |
| GET / POST `/writing/sessions` | List sessions as `{sessions:[{id,title,skill}]}`, or create one from `{title,skill}`. Accepted skills are `patent-disclosure`, `patent-application`, `patent-oa`, `patent-docket` and `software-copyright`. |
| DELETE `/writing/sessions/{id}` | Delete the writing project, materials and outputs. Returns `{deleted}`. |
| GET / PUT `/writing/sessions/{id}/draft` | GET returns `{title,blocks:[{anchor,heading,text}],chars,updated_at}`. PUT accepts `{markdown,updated_at}` with the exact timestamp read from GET and returns the revised draft. On 409, reopen the updated draft. |
| POST `/writing/sessions/{id}/materials?name={filename}` | Send raw bytes, up to 50 MiB for ordinary files and 200 MiB for ZIP archives. Returns `{name,size}` with extracted project statistics for a valid ZIP. |
| POST `/writing/sessions/{id}/chat` | Send JSON with nonempty `prompt` and optional `language`, `resume` (default true), `anchor`, `selection`. Receives server-sent events. The final event is `done` with generated text or `error` with the reason, followed by `[DONE]`. |
| POST `/writing/sessions/{id}/stop` | Stop the active turn. Returns `{stopped}`. |
| GET `/writing/sessions/{id}/files` | Lists output files as `{files:[{path,size,mtime}]}`. |
| GET `/writing/sessions/{id}/files/outputs/{path}` | Download an output file. Percent-encode each path segment. |
| POST `/writing/sessions/{id}/rebuild-final` | Rebuild final software copyright materials from a complete draft. Retrieve the new files from the project outputs. |

Use an accessible V-Scheduler model and check it is enabled if the catalog is empty. Retry a disconnected writing request by reopening the project and checking the current draft. Check the active model and materials before repeating generation. Invalid or missing credentials return 401, inaccessible documents return 404, revisions can return 409, oversized inputs return 413, and dependency failures return 502 or 503.

Send MCP Streamable HTTP requests to `/mcp` under the same base or `http://mroffice:3410/mcp` from the VOS app network. Initialize first, then send the returned `Mcp-Session-Id` and negotiated `MCP-Protocol-Version`. Use `tools/list` for exact argument schemas. The core tools create, open, list, read, replace and export the user's documents. The VOS instance exports supported native files, Markdown and CSV. v-harness accesses the API through the `mroffice` skill using the current tenant's authorization.

### Public files API

Use the same VOS app bearer token. Public directory access is checked with VOS on each call, and save requires effective read/write access. Reads require the VOS file download permission where applicable. The API accepts no host path. For all endpoints except the directory list, provide the URL-encoded `directory` ID from the list and a percent-encoded relative `path`. Use an empty path for a directory root and a file path for file and presence operations. Absolute paths, empty segments, parent segments, control characters, and backslashes are rejected.

| Method and path | Request and success response |
| --- | --- |
| GET `/api/shared` | Returns `{directories:[{id,name,writable}]}` for up to 1,000 accessible directories. `id` and `name` are strings, `writable` is boolean. An empty list means no accessible directory. |
| GET `/api/shared/entries` | Returns `{entries:[{name,folder,size}]}` for the selected directory or subfolder. `name` is the basename, `folder` is boolean, `size` is bytes. Unsupported files are omitted and an empty result returns `[]`. |
| GET `/api/shared/file` | Returns the original UTF-8 bytes as `application/octet-stream`. `X-File-Revision` is a lowercase SHA-256 digest and `X-File-Writable` is `true` or `false`. |
| POST `/api/shared/file` | Create a file in a writable public directory. Include the name and extension in `path`. The file name is limited to 255 bytes. Send up to 2 MiB of UTF-8 bytes. Returns 201 and `{revision}`. An existing name returns 409. |
| GET `/api/shared/live` | Get the shared draft with read/write access. Optionally send the previously observed `version` and `fileRevision`; returns 204 when both are unchanged. Otherwise returns `{version,fileRevision,content}`, with lowercase SHA-256 revisions and UTF-8 text content. |
| PUT `/api/shared/live` | Send the observed draft `version` in `If-Match` and up to 2 MiB of edited UTF-8 bytes. Returns the merged draft using the GET schema. Expired bases and overlapping edits return 409. |
| PUT `/api/shared/file` | Send the edited UTF-8 bytes, as `application/octet-stream`, and the previous `X-File-Revision` value in `If-Match`. For a live draft, use `fileRevision` in `If-Match`, the draft version in `X-Live-Version`, and send the exact draft bytes. Returns `{revision}` on success. A stale revision returns 409. |
| POST `/api/shared/presence` | Send JSON `{session,state}` up to 256 bytes. `session` is a client-generated UUID or 8–64 ASCII letters, digits, or hyphens. `state` is `open`, `editing`, or `closed`. Resend every 2.5 seconds and send `closed` on exit. Returns `{people:[{name,state}],revision,writable}`. Other accounts appear once with their VOS display name and `open` or `editing`; read-only sessions are reported as `open`. Own sessions are omitted. `revision` is the latest saved digest in the room or null. `writable` is boolean. Entries expire after 15 seconds. |

For example, use `curl -H "Authorization: Bearer $VOS_ACCESS_TOKEN" "https://<vos-host>/app/com.ictrek.mroffice/api/shared/file?directory=<directory-id>&path=Team%2FNotes.mrdoc"`. Response errors are JSON `{error}`. 400 means invalid path, ID, revision, or presence request. 401 requires signing in again. 403 means access is missing or the directory is read-only for save. 404 means the public file was not found. 405 means the method or route is unsupported. 409 indicates a newer version. 413 means the request or file is too large. 415 means the format or encoding is unsupported. 500 or 502 indicates an unexpected service response or a rejected platform operation, and 503 means VOS could not be reached. On a failed save, keep your working copy and check the current file before retrying.
