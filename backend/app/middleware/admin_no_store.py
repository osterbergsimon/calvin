"""Middleware that keeps answers given with admin rights out of every cache."""

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# Set on ``request.state`` by the route policy when admin rights counted.
ADMIN_ANSWER_STATE = "admin_answer"


def no_store_headers(scope: Scope) -> dict[str, str]:
    """``Cache-Control: no-store`` when admin rights counted for this request, else nothing."""
    marked = scope.get("state", {}).get(ADMIN_ANSWER_STATE)
    return {"Cache-Control": "no-store"} if marked else {}


class AdminNoStoreMiddleware:
    """Pure-ASGI wrapper: ``Cache-Control: no-store`` on every admin answer.

    The route policy marks the request whenever a check for admin succeeds, so a
    new admin route is covered without being listed. The header is set here, not
    in the policy's dependency, because a handler that returns its own
    ``Response`` would drop it. It replaces the route's own ``Cache-Control``.

    Two limits. The header is decided when the answer starts: a streaming body
    that first asks for admin while it is being sent comes too late, so check in
    the handler, before returning the response. And Starlette answers an
    unhandled exception outside every middleware, so the 500 handler in
    ``app.main`` adds :func:`no_store_headers` itself.
    """

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        # Made here so the policy marks this very dict, not one made further in.
        scope.setdefault("state", {})

        async def send_marked(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update(no_store_headers(scope))
            await send(message)

        await self.app(scope, receive, send_marked)
