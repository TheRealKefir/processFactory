const SUPPORTED_ROOT_VERSIONS: readonly number[] = [1, 2, 3];
const LEGACY_SHEET_VERSIONS: readonly number[] = [1];

/** Unsupported input versions must never be relabelled by document migration. */
export class UnsupportedSchemaVersionError extends Error {
  readonly code = 'UNSUPPORTED_SCHEMA_VERSION';
  readonly supportedVersions: readonly number[];

  constructor(
    readonly fieldPath: string,
    readonly receivedVersion: unknown,
    supportedVersions: readonly number[],
  ) {
    super(`Неподдерживаемая версия схемы в ${fieldPath}. Поддерживаются версии: ${supportedVersions.join(', ')}.`);
    this.name = 'UnsupportedSchemaVersionError';
    this.supportedVersions = Object.freeze([...supportedVersions]);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkedVersion(
  value: unknown,
  fieldPath: string,
  supportedVersions: readonly number[],
  allowMissing: boolean,
): number {
  const effectiveVersion = value === undefined && allowMissing ? 1 : value;
  if (typeof effectiveVersion !== 'number' || !supportedVersions.includes(effectiveVersion)) {
    throw new UnsupportedSchemaVersionError(fieldPath, value, supportedVersions);
  }
  return effectiveVersion;
}

/** Checks the complete version envelope without cloning or changing document values. */
export function assertSupportedDocumentVersions(raw: unknown): void {
  if (!isRecord(raw)) {
    throw new TypeError('Некорректный формат документа проекта: ожидался JSON-объект.');
  }
  const rootVersion = checkedVersion(raw['schemaVersion'], 'schemaVersion', SUPPORTED_ROOT_VERSIONS, true);
  const sheets = raw['sheets'];
  if (!Array.isArray(sheets)) {
    throw new TypeError('Некорректный формат документа проекта: sheets должен быть массивом.');
  }
  const legacy = rootVersion === 1;
  const supportedSheetVersions = legacy ? LEGACY_SHEET_VERSIONS : [rootVersion];
  for (let index = 0; index < sheets.length; index++) {
    const sheet: unknown = sheets[index];
    if (!isRecord(sheet)) {
      throw new TypeError(`Лист с индексом ${index} имеет некорректную структуру.`);
    }
    checkedVersion(sheet['schemaVersion'], `sheets[${index}].schemaVersion`, supportedSheetVersions, legacy);
    if (rootVersion < 3 && Object.hasOwn(sheet, 'hierarchy')) {
      throw new TypeError(`Поле sheets[${index}].hierarchy допустимо только в схеме 3.`);
    }
  }
}
