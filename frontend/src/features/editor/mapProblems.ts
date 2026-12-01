import type { LossCase8D, MudaType, ProcessSheet, ProjectDocument } from '../../types/domain';

export const MAP_MUDA: MudaType[] = ['Перепроизводство', 'Избыточные запасы', 'Излишняя транспортировка', 'Лишние движения', 'Избыточная обработка', 'Брак и переделка', 'Ожидание'];
export interface MapProblemContext { projectId: string; sheetId: string; entityId: string; id: string }
export interface MapProblemFields { observation: string; mudaType: MudaType | ''; hypothesis: string }
export interface NumberedProblem { loss: LossCase8D; number: number }

export function mapObjectTitle(sheet: ProcessSheet, id: string): string | undefined {
  const entities = [...sheet.nodes, ...sheet.groups];
  const entity = entities.find(item => item.id === id);
  if (entity) return entity.title;
  const edge = sheet.edges.find(item => item.id === id);
  if (edge) return `${entities.find(item => item.id === edge.from)?.title ?? 'Объект удалён'} → ${entities.find(item => item.id === edge.to)?.title ?? 'Объект удалён'}`;
}

export function createMapProblem(project: ProjectDocument | undefined, context: MapProblemContext, fields: MapProblemFields): LossCase8D {
  if (!project || project.id !== context.projectId) throw new Error('Исходный проект недоступен. Ввод сохранён в форме.');
  const sheet = project.sheets.find(item => item.id === context.sheetId);
  if (!sheet) throw new Error('Исходный лист удалён. Новую проблему сохранить нельзя.');
  const nodeTitle = mapObjectTitle(sheet, context.entityId);
  if (nodeTitle === undefined) throw new Error('Объект удалён. Новую проблему сохранить нельзя.');
  if (!MAP_MUDA.includes(fields.mudaType as MudaType)) throw new Error('Выберите вид потери.');
  const observation = fields.observation.trim();
  if (!observation || observation.length > 10000) throw new Error('Опишите наблюдение: от 1 до 10 000 символов.');
  return { id: context.id, sheetId: context.sheetId, nodeOrEdgeId: context.entityId, nodeTitle: Array.from(nodeTitle).length>200?Array.from(nodeTitle).slice(0,199).join('')+'…':nodeTitle,
    mudaType: fields.mudaType as MudaType, observation, whys: fields.hypothesis.trim() ? [fields.hypothesis.trim()] : [], rootWhyIndex: -1,
    ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft', linkedOptimizationAction: 'custom' };
}

/** Hidden steps contribute to their table while retaining the original loss identity. */
export function collectMapProblems(losses: LossCase8D[], sheet: ProcessSheet): Map<string, NumberedProblem[]> {
  const result = new Map<string, NumberedProblem[]>(), seen = new Set<string>();
  losses.forEach((loss, index) => {
    if (seen.has(loss.id)) return;
    seen.add(loss.id);
    if (loss.sheetId !== sheet.id || mapObjectTitle(sheet, loss.nodeOrEdgeId) === undefined) return;
    const node = sheet.nodes.find(item => item.id === loss.nodeOrEdgeId);
    const target = node?.kind === 'step' && sheet.viewLevel !== 'steps' ? node.stationGroupId : loss.nodeOrEdgeId;
    if (!target || mapObjectTitle(sheet, target) === undefined) return;
    result.set(target, [...result.get(target) ?? [], { loss, number: index + 1 }]);
  });
  return result;
}
