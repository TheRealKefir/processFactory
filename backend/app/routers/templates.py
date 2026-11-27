from fastapi import APIRouter

from app.routers.dependencies import User
from app.schemas.common import TemplatesResponse

router = APIRouter(prefix="/api/templates", tags=["templates"])


@router.get("", response_model=TemplatesResponse)
async def templates(user: User) -> TemplatesResponse:
    return TemplatesResponse(items=[])
