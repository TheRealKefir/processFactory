"""Uvicorn loop factory compatible with psycopg async connections on Windows."""

import asyncio


def selector_loop_factory() -> asyncio.AbstractEventLoop:
    """Use a selector loop: psycopg does not support Windows ProactorEventLoop."""
    return asyncio.SelectorEventLoop()
