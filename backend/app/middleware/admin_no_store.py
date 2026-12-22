"""Middleware that keeps answers given with admin rights out of every cache."""

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# Set on ``request.state`` by the route policy when admin rights counted.
ADMIN_ANSWER_STATE = "admin_answer"


class AdminNoStoreMiddleware:
    """Pure-ASGI wrapper: ``Cache-Control: no-store`` on every admin answer.

    The route policy marks the request whenever a check for admin succeeds, so a
    new admin route is covered without being listed. The header is set here, not
    in the policy's dependency, because a handler that returns its own
    ``Response`` would drop it. It replaces the route's own ``Cache-Control``.
    """

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        state = scope.setdefault("state", {})

        async def send_marked(message: Message) -> None:
            if message["type"] == "http.response.start" and state.get(ADMIN_ANSWER_STATE):
                MutableHeaders(scope=message)["Cache-Control"] = "no-store"
            await send(message)

        await self.app(scope, receive, send_marked)
