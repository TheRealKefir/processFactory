import { createEmptySheet } from '../../data/defaultConfigs';
import { addElement } from './model';
export function hierarchyFixture() {
  const sheet = createEmptySheet('sheet');
  sheet.nodes = []; sheet.edges = [];
  addElement(sheet, 'group', 'a', undefined, 100, 100);
  addElement(sheet, 'group', 'b', undefined, 100, 100);
  addElement(sheet, 'step', 'a1', 'a'); addElement(sheet, 'step', 'b1', 'b');
  addElement(sheet, 'warehouse', 'w');
  sheet.edges = ['e1', 'e2'].map(id => ({ id, from: 'w', to: 'a', method: 'Вручную', timeValue: 2, timeUnit: 'сек', batchSize: 1, bufferCapacity: null, costRub: 0 }));
  sheet.hierarchy = { containers: [{ id: 'p', title: 'Процесс', parentContainerId: null, memberEntityIds: ['a'] }] };
  return sheet;
}

