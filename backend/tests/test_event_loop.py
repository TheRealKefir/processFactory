"""Check the native Windows launch configuration without a running database."""

import asyncio

from uvicorn import Config


def test_uvicorn_custom_loop_supports_psycopg() -> None:
    config = Config("app.main:app", loop="app.core.event_loop:selector_loop_factory")
    factory = config.get_loop_factory()
    assert factory is not None
    loop = factory()
    try:
        assert isinstance(loop, asyncio.SelectorEventLoop)
        assert loop.run_until_complete(asyncio.sleep(0, result="ready")) == "ready"
    finally:
        loop.close()
