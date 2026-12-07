"""Standalone VOS drafting service using the vendored writing workflows."""
from contextlib import asynccontextmanager
from hashlib import sha256
import json
import logging
import os

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

import ai
from model_access import lease, vos_token_for

USERINFO = os.environ["VOS_OIDC_USERINFO_URL"]
SCHEDULER = os.environ["V_SCHEDULER_URL"].rstrip("/")
WORKFLOWS = {"patent-disclosure", "patent-application", "patent-oa", "patent-docket", "software-copyright"}
LOG = logging.getLogger("mroffice-writing")


async def current_user(request: Request) -> str:
    token = ai._bearer_token(request)
    if not token:
        raise HTTPException(401, "VOS access token required")
    async with httpx.AsyncClient(timeout=8, trust_env=False) as client:
        try:
            response = await client.get(USERINFO, headers={"Authorization": f"Bearer {token}"})
            if response.status_code in (401, 403):
                raise HTTPException(401, "Invalid VOS access token")
            response.raise_for_status()
            body = response.json()
        except (ValueError, httpx.HTTPError) as exc:
            raise HTTPException(503, "VOS identity service unavailable") from exc
    if not isinstance(body, dict):
        raise HTTPException(503, "Invalid VOS identity response")
    if body.get("code", 0) != 0:
        raise HTTPException(401, "Invalid VOS access token")
    claims = body.get("data", body)
    if not isinstance(claims, dict):
        raise HTTPException(401, "Invalid VOS identity response")
    subject = claims.get("sub", claims.get("id", claims.get("user_id")))
    if type(subject) not in (int, str) or not str(subject).strip():
        raise HTTPException(401, "VOS user ID required")
    return sha256(f"vos-oidc\0{subject}".encode()).hexdigest()


@asynccontextmanager
async def lifespan(_app):
    if os.geteuid() != 0 or ai.RUN_UID != 0:
        raise RuntimeError("Writing requires per-user agent UIDs")
    ai.init_ai(username_resolver=current_user, log=LOG)
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
prefix = "/api/v1/ai"


@app.get("/health")
async def health():
    return {"ok": True}


@app.get(prefix + "/models")
async def models(request: Request):
    return await ai.list_models(request)


class ModelChoice(BaseModel):
    model: str


@app.put(prefix + "/model")
async def select_model(request: Request, body: ModelChoice):
    username = await current_user(request)
    try:
        rows = await ai._fetch_scheduler_models(ai._bearer_token(request))
    except RuntimeError as exc:
        raise HTTPException(502, "V-Scheduler models unavailable") from exc
    if body.model not in {row["id"] for row in rows}:
        raise HTTPException(400, "Choose an available V-Scheduler chat model")
    async with ai._settings_lock:
        ai.save_settings(username, {"model": body.model})
    return {"selected": body.model}


@app.post(prefix + "/sessions")
async def create_session(request: Request, body: ai.CreateSessionRequest):
    if body.skill not in WORKFLOWS:
        raise HTTPException(400, "Unknown writing workflow")
    return await ai.post_session(request, body)


@app.post(prefix + "/sessions/{sid}/chat")
async def chat(request: Request, sid: str, body: ai.ChatRequest):
    username = await current_user(request)
    ai.session_dir(username, sid)
    skill = ai._session_skill(username, sid)
    if skill not in WORKFLOWS:
        raise HTTPException(404, "Writing project not found")
    if body.prompt.strip():
        body.prompt = f"Use the {skill} workflow for this project.\n\n{body.prompt}"
    body.autosave = False
    body.save = False
    stream = await ai.chat(request, sid, body)

    async def stream_turn():
        with lease(ai._bearer_token(request)):
            async for event in stream.body_iterator:
                yield event

    return StreamingResponse(stream_turn(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store"})


# Keep the upstream workflow and material handling on an explicit API surface.
for method, path, endpoint in [
    ("DELETE", "/sessions/{sid}", ai.delete_session),
    ("GET", "/sessions/{sid}/draft", ai.get_draft),
    ("POST", "/sessions/{sid}/stop", ai.stop_session),
    ("POST", "/sessions/{sid}/materials", ai.upload_material),
    ("POST", "/sessions/{sid}/rebuild-final", ai.rebuild_final_docx),
]:
    app.add_api_route(prefix + path, endpoint, methods=[method])


@app.get(prefix + "/sessions")
async def sessions(request: Request):
    username = await current_user(request)
    rows = ai.list_sessions(username)
    return {"sessions": [
        {"id": row["id"], "title": row["title"], "skill": row["skill"]}
        for row in rows if row.get("skill") in WORKFLOWS
    ]}


class DraftUpdate(BaseModel):
    markdown: str
    updated_at: float


@app.put(prefix + "/sessions/{sid}/draft")
async def update_draft(request: Request, sid: str, body: DraftUpdate):
    username = await current_user(request)
    ai.session_dir(username, sid)
    draft = ai.load_draft(username, sid)
    if sid in ai._running or body.updated_at != draft.get("updated_at"):
        raise HTTPException(409, "Draft changed. Reopen it before saving.")
    if len(body.markdown) > 2_000_000:
        raise HTTPException(413, "Draft too large")
    draft["blocks"] = ai.markdown_to_blocks(body.markdown, draft.get("title") or "")
    ai.save_draft(username, sid, draft)
    return ai.public_draft(draft)


@app.get(prefix + "/sessions/{sid}/files")
async def output_list(request: Request, sid: str):
    original = await ai.list_files(request, sid)
    return {"files": [entry for entry in json.loads(original.body)["files"] if entry["path"].startswith("outputs/")]}


@app.get(prefix + "/sessions/{sid}/files/outputs/{path:path}")
async def output(request: Request, sid: str, path: str):
    username = await current_user(request)
    directory = ai.session_dir(username, sid) / "outputs"
    target = (directory / path).resolve()
    if not target.is_relative_to(directory.resolve()):
        raise HTTPException(404, "Output not found")
    return await ai.get_file(request, sid, f"outputs/{path}")


@app.post("/internal/v1/chat/completions")
async def inference(request: Request):
    token = vos_token_for(ai._bearer_token(request))
    if not token:
        raise HTTPException(401, "Invalid inference lease")
    client = httpx.AsyncClient(timeout=httpx.Timeout(240, connect=10), trust_env=False)
    try:
        upstream = await client.send(client.build_request(
            "POST", SCHEDULER + "/v1/chat/completions",
            headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
            content=request.stream(),
        ), stream=True)
    except httpx.HTTPError as exc:
        await client.aclose()
        raise HTTPException(502, "V-Scheduler inference unavailable") from exc

    async def forwarding():
        try:
            async for chunk in upstream.aiter_bytes():
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(forwarding(), status_code=upstream.status_code, media_type=upstream.headers.get("content-type"))
