"""Unified Russian-language API error model and FastAPI exception handlers."""

from typing import Any, Literal

import structlog
from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = structlog.get_logger(__name__)

ErrorCode = Literal[
    "BAD_REQUEST",
    "AUTH_INVITE_INVALID",
    "AUTH_REQUIRED",
    "AUTH_INVALID_CREDENTIALS",
    "AUTH_TOKEN_EXPIRED",
    "AUTH_TOKEN_INVALID",
    "AUTH_REFRESH_REUSED",
    "FORBIDDEN_ROLE",
    "REGISTRATION_DISABLED",
    "RESOURCE_NOT_FOUND",
    "VERSION_CONFLICT",
    "RESOURCE_ALREADY_EXISTS",
    "VALIDATION_ERROR",
    "UNSUPPORTED_SCHEMA_VERSION",
    "RATE_LIMIT_EXCEEDED",
    "SERVICE_UNAVAILABLE",
    "INTERNAL_ERROR",
]


class FieldErrorItem(BaseModel):
    """Structured field-level validation or conflict error."""

    field: str
    message: str
    code: str


class ErrorResponse(BaseModel):
    """Canonical error response body across all HTTP 4xx/5xx responses."""

    detail: str
    code: ErrorCode
    field_errors: list[FieldErrorItem] = Field(default_factory=list)
    meta: dict[str, Any] = Field(default_factory=dict)


class AppError(Exception):
    """Domain/service error mapped directly to canonical JSON ErrorResponse."""

    def __init__(
        self,
        status_code: int,
        code: ErrorCode,
        detail: str,
        *,
        field_errors: list[FieldErrorItem] | None = None,
        meta: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.code: ErrorCode = code
        self.detail = detail
        self.field_errors = field_errors or []
        self.meta = meta or {}
        self.headers = headers


_STATUS_TO_ERROR: dict[int, tuple[ErrorCode, str]] = {
    status.HTTP_400_BAD_REQUEST: ("BAD_REQUEST", "Некорректный запрос."),
    status.HTTP_401_UNAUTHORIZED: ("AUTH_REQUIRED", "Требуется авторизация."),
    status.HTTP_403_FORBIDDEN: ("FORBIDDEN_ROLE", "Доступ запрещён."),
    status.HTTP_404_NOT_FOUND: ("RESOURCE_NOT_FOUND", "Ресурс не найден."),
    status.HTTP_405_METHOD_NOT_ALLOWED: ("BAD_REQUEST", "Метод HTTP не поддерживается."),
    status.HTTP_409_CONFLICT: ("VERSION_CONFLICT", "Конфликт состояния ресурса."),
    status.HTTP_422_UNPROCESSABLE_CONTENT: (
        "VALIDATION_ERROR",
        "Ошибка валидации входных данных.",
    ),
    status.HTTP_429_TOO_MANY_REQUESTS: (
        "RATE_LIMIT_EXCEEDED",
        "Превышен лимит запросов. Повторите попытку позже.",
    ),
    status.HTTP_503_SERVICE_UNAVAILABLE: (
        "SERVICE_UNAVAILABLE",
        "Сервис временно недоступен.",
    ),
}

_PYDANTIC_MESSAGES_RU: dict[str, str] = {
    "missing": "Обязательное поле не заполнено.",
    "extra_forbidden": "Передано недопустимое лишнее поле.",
    "string_too_short": "Значение слишком короткое.",
    "string_too_long": "Значение превышает допустимую длину.",
    "string_pattern_mismatch": "Значение не соответствует допустимому формату.",
    "greater_than": "Значение должно быть строго больше допустимого порога.",
    "greater_than_equal": "Значение не может быть меньше допустимого минимума.",
    "less_than": "Значение должно быть строго меньше допустимого порога.",
    "less_than_equal": "Значение превышает допустимый максимум.",
    "int_parsing": "Ожидалось целое число.",
    "float_parsing": "Ожидалось число.",
    "decimal_parsing": "Ожидалось десятичное число.",
    "decimal_max_digits": "Превышена допустимая точность десятичного числа.",
    "decimal_max_places": "Слишком много знаков после десятичной точки.",
    "decimal_whole_digits": "Слишком много цифр в целой части числа.",
    "bool_parsing": "Ожидалось логическое значение (да/нет).",
    "uuid_parsing": "Ожидался корректный идентификатор UUID.",
    "literal_error": "Указано недопустимое значение из списка разрешённых.",
    "list_type": "Ожидался список значений.",
    "dict_type": "Ожидался JSON-объект.",
    "too_short": "Количество элементов меньше допустимого минимума.",
    "too_long": "Количество элементов превышает допустимый максимум.",
    "finite_number": "Нечисловые и бесконечные значения (NaN/Infinity) запрещены.",
}


def _localize_pydantic_error(err: dict[str, Any]) -> FieldErrorItem:
    loc_parts = [str(part) for part in err.get("loc", ())]
    field_path = ".".join(loc_parts) if loc_parts else "body"
    err_type = str(err.get("type", "value_error"))
    raw_msg = str(err.get("msg", ""))

    if err_type == "value_error":
        cleaned = raw_msg.removeprefix("Value error, ").strip()
        message = cleaned if _contains_cyrillic(cleaned) else "Некорректное значение поля."
    else:
        message = _PYDANTIC_MESSAGES_RU.get(err_type, "Некорректное значение поля.")
        ctx = err.get("ctx")
        if isinstance(ctx, dict):
            if err_type == "string_too_short" and "min_length" in ctx:
                message = f"Минимальная длина поля — {ctx['min_length']} симв."
            elif err_type == "string_too_long" and "max_length" in ctx:
                message = f"Максимальная длина поля — {ctx['max_length']} симв."
            elif err_type == "greater_than_equal" and "ge" in ctx:
                message = f"Значение должно быть не меньше {ctx['ge']}."
            elif err_type == "greater_than" and "gt" in ctx:
                message = f"Значение должно быть больше {ctx['gt']}."
            elif err_type == "less_than_equal" and "le" in ctx:
                message = f"Значение должно быть не больше {ctx['le']}."
            elif err_type == "literal_error" and "expected" in ctx:
                message = f"Допустимые значения: {ctx['expected']}."
            elif err_type == "decimal_max_digits" and "max_digits" in ctx:
                message = f"Допустимо не более {ctx['max_digits']} значащих цифр."
            elif err_type == "decimal_max_places" and "decimal_places" in ctx:
                message = f"Допустимо не более {ctx['decimal_places']} знаков после точки."
            elif err_type == "decimal_whole_digits" and "whole_digits" in ctx:
                message = f"Допустимо не более {ctx['whole_digits']} цифр в целой части."

    return FieldErrorItem(
        field=field_path,
        message=message,
        code=err_type.upper(),
    )


def _contains_cyrillic(text: str) -> bool:
    return any("а" <= ch.lower() <= "я" or ch.lower() == "ё" for ch in text)


def register_exception_handlers(app: FastAPI) -> None:
    """Attach unified Russian-language JSON error handlers to FastAPI app."""

    @app.exception_handler(AppError)
    async def handle_app_error(_: Request, exc: AppError) -> JSONResponse:
        body = ErrorResponse(
            detail=exc.detail,
            code=exc.code,
            field_errors=exc.field_errors,
            meta=exc.meta,
        )
        return JSONResponse(
            status_code=exc.status_code,
            content=body.model_dump(mode="json"),
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        field_errors = [_localize_pydantic_error(dict(err)) for err in exc.errors()]
        body = ErrorResponse(
            detail="Ошибка валидации входных данных. Проверьте заполненные поля.",
            code="VALIDATION_ERROR",
            field_errors=field_errors,
            meta={},
        )
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            content=body.model_dump(mode="json"),
        )

    @app.exception_handler(StarletteHTTPException)
    @app.exception_handler(HTTPException)
    async def handle_http_exception(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code, default_detail = _STATUS_TO_ERROR.get(
            exc.status_code, ("BAD_REQUEST", "Ошибка обработки HTTP-запроса.")
        )
        raw_detail = str(exc.detail) if exc.detail else ""
        detail = raw_detail if _contains_cyrillic(raw_detail) else default_detail
        body = ErrorResponse(
            detail=detail,
            code=code,
            field_errors=[],
            meta={},
        )
        return JSONResponse(
            status_code=exc.status_code,
            content=body.model_dump(mode="json"),
            headers=dict(exc.headers) if exc.headers else None,
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_exception(request: Request, exc: Exception) -> JSONResponse:
        logger.error(
            "unhandled_server_error",
            method=request.method,
            path=request.url.path,
            exc_type=type(exc).__name__,
        )
        body = ErrorResponse(
            detail="Внутренняя ошибка сервера.",
            code="INTERNAL_ERROR",
            field_errors=[],
            meta={},
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content=body.model_dump(mode="json"),
        )
