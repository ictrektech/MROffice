"""Short-lived inference credentials for the local writing agent."""
from contextlib import contextmanager
from contextvars import ContextVar
from secrets import token_urlsafe

turn_key: ContextVar[str | None] = ContextVar("turn_key", default=None)
_active: dict[str, str] = {}


@contextmanager
def lease(vos_token: str):
    key = token_urlsafe(32)
    context = turn_key.set(key)
    _active[key] = vos_token
    try:
        yield
    finally:
        _active.pop(key, None)
        turn_key.reset(context)


def vos_token_for(key: str) -> str | None:
    return _active.get(key)
