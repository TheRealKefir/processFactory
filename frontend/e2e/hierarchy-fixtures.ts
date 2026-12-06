/** Synthetic E2E inputs only. No manufacturing seeds, stores, API or fabricated DES history. */
import { createEmptyProject, createEmptySheet } from '../src/data/defaultConfigs';
import type { ProcessSheet, ProcessNode, ProcessEdge, WorkstationGroup, ProjectDocument, LossCase8D } from '../src/types/domain';
const stamp = '2026-12-05T00:00:00.000Z';
const clone = <T,>(value: T): T => structuredClone(value);
const valid = new Map<string, ProjectDocument>();
function project(id: string, name: string, sheets: ProcessSheet[]): ProjectDocument {
  return {...createEmptyProject(id,'guest', name,stamp), sheets, activeSheetId:sheets[0]!.id};
}
function finite(sheet: ProcessSheet, stock=8, durationMin=20) {
  sheet.shiftConfig = {...sheet.shiftConfig, shiftLabel:sheet.name, durationMin, taktSec:120, targetOutput:8, vppLimitMin:10, timeUnitConfirmed:true, qualityYieldPct:100, reworkUnits:0, defectUnits:0, initialPipelineWip:false, initialWipByEdge:{}, singleSharedLogist:true, marksMode:'auto', controlMarkMinutes:durationMin===20?[2,4,6,8,10,12,14,16,18,20]:[durationMin], planProfile:'linear', simulationSeed:42};
  sheet.nodes.filter(n=>n.kind==='warehouse').forEach(n=>{n.stockQty=stock;});
  // Explicit synthetic prices, not factory/commercial assumptions or a business template.
  sheet.finance = {operatorWageRub:100,logistWageRub:120,logistCount:1,otkWageRub:90,otkCount:0,prodLeadWageRub:80,laborManagerWageRub:70,imprManagerWageRub:60,imprManagerCount:0,areaRatePerSqmRub:2,totalAreaSqm:1,tableCostRub:5,screwdriverCostRub:3,screwdriversCount:0,materialCostPerUnitRub:1,fixedOverheadOhrRub:7,safetyFinePerViolationRub:10,revenuePerUnitRub:30,clientClaimsRub:0,costPeriod:'shift',shiftCountPerPeriod:1,workingDaysPerPeriod:1,depreciationPeriodShifts:1,depreciationMode:'per_period_allocated',costAccountingMode:'normalized_period',deriveCountsFromGraph:true,fixedOverheadAllocationFactor:1};
  sheet.personnel = {workScore:8,teamScore:7,leaderScore:6,idleLimitPct:10};
  return sheet;
}
function flatSheet(id: string, name: string) {
  const s=finite(createEmptySheet(id,name));
  s.nodes[1]!.title='Операция 45 с'; s.nodes[1]!.timeValue=45;
  s.edges.forEach(e=>{e.timeValue=2;e.batchSize=1;e.bufferCapacity=null;e.costRub=0;});
  s.nzpItems=[{id:'nzp-test-part',name:'Тестовая деталь',priceRub:2,qtyStart:3,qtyEnd:5,isFastener:false},{id:'nzp-test-fastener',name:'Тестовый крепёж',priceRub:1,qtyStart:10,qtyEnd:8,isFastener:true}];
  return s;
}
function group(id: string, title: string, x: number, y: number): WorkstationGroup {return {id,code:id,title,kind:'workstation',x,y,w:240,h:200,staff:1,executionMode:'serial',cycleTimeSource:'steps_sum',tableCostRub:5,equipmentCostRub:3,areaSqm:1,locked:false,collapsed:true};}
function node(id: string, kind: ProcessNode['kind'], title: string, x: number, y: number, time=0): ProcessNode {return {id,kind,title,x,y,timeValue:time,timeUnit:'сек',staff:['warehouse','output','ref'].includes(kind)?0:1,overheadRub:0,locked:false,...(!['warehouse','output','ref'].includes(kind)?{executionMode:'serial' as const}: {})};}
function step(id: string, owner: string, no: number, title: string, time: number, x: number, y: number, deps?: string[]): ProcessNode {return {...node(id,'step',title,x,y,time),stationGroupId:owner,stepNo:no,...(deps===undefined?{}:{dependsOnStepIds:deps}),qualityCriterion:'Тестовая отметка совпадает с образцом',tooling:'Тестовый инструмент',requiredSkill:'Тестовый навык'};}
function edge(id: string, from: string, to: string, time=2, batch=1, capacity: number|null=null): ProcessEdge {return {id,from,to,method:'Вручную',timeValue:time,timeUnit:'сек',batchSize:batch,bufferCapacity:capacity,costRub:0};}
function hSheet(id='h-main', refId='h-ref') {
  const s=finite(createEmptySheet(id,'Синтетика H — основной лист'),24);
  s.groups=[group('A','Группа A',280,80),group('B','Группа B',620,80),group('C','Группа C',960,80)];
  s.nodes=[{...node('W','warehouse','Склад W',40,180),stockQty:24},node('O','output','Выпуск O',1280,180),{...node('R','ref','Навигация R',620,440),refSheetId:refId},step('a1','A',1,'Действие A1',12,300,100,[]),step('a2','A',2,'Действие A2',18,300,170,['a1']),step('b1','B',1,'Действие B1',15,640,100),step('c1','C',1,'Действие C1 — поле зависимостей отсутствует',8,980,100),step('c2','C',2,'Действие C2 — явная пустая зависимость',10,980,170,[])];
  s.edges=[edge('e-wa-1','W','A',2,1,8),edge('e-wa-2','W','A',3,2,6),edge('e-ab','A','B',1),edge('e-bc','B','C',2),edge('e-ac','A','C',4),edge('e-co','C','O',1),edge('e-ref','B','R',0)];
  s.hierarchy={containers:[{id:'P',title:'Процесс P',parentContainerId:null,memberEntityIds:['A']},{id:'D',title:'Подпроцесс D',parentContainerId:'P',memberEntityIds:['C']}]};
  s.stickies=[{id:'h-note',x:40,y:460,text:'Синтетика QA: P включает A и D(C); B снаружи. Никаких отраслевых правил.'}];
  return s;
}
const flat=project('fx-flat','FX-FLAT — синтетический плоский поток',[flatSheet('flat-main','Исходная синтетическая смена'),flatSheet('flat-second','Вторая синтетическая смена')]);
flat.sheets[1]!.nodes[1]!.title='Вторая операция 45 с'; valid.set('fx-flat',flat);
const h=project('fx-h','FX-H — точные границы и оригинальные связи',[hSheet(),flatSheet('h-ref','Лист навигации R')]);valid.set('fx-h',h);
const implicit=clone(h);implicit.id='fx-h-c2-implicit';implicit.name='FX-H — C2 наследует предыдущий шаг';delete implicit.sheets[0]!.nodes.find(n=>n.id==='c2')!.dependsOnStepIds;valid.set('fx-h-c2-implicit',implicit);
function cascade(survivor: boolean) {
 const s=hSheet('cascade-main','cascade-ref');s.name=survivor?'Каскад — P сохраняет B':'Каскад — единственный потомок A';
 s.groups=s.groups.filter(g=>g.id!=='C');s.nodes=s.nodes.filter(n=>!['R','c1','c2'].includes(n.id));
 s.edges=[edge('e-wa','W','A'),edge('e-ab','A','B'),edge('e-bo','B','O')];s.stickies=[];
 s.hierarchy={containers:[{id:'P',title:'Предок P',parentContainerId:null,memberEntityIds:survivor?['B']:[]},{id:'C',title:'Предок C',parentContainerId:'P',memberEntityIds:[]},{id:'D',title:'Целевой D',parentContainerId:'C',memberEntityIds:['A']}]};
 return project(survivor?'fx-cascade-survivor':'fx-cascade-sole',survivor?'FX-CASCADE — сохраняющийся P':'FX-CASCADE — D C P', [s]);
}
valid.set('fx-cascade-sole',cascade(false));valid.set('fx-cascade-survivor',cascade(true));
// Reuses the concrete finite .125 / .125 / 0 pattern from e2e/buffer-playback.spec.ts.
const qs=finite(createEmptySheet('q0-main','Q0 — дробные и одновременные события'),5);
qs.nodes.forEach(n=>{n.y=40;});qs.nodes[1]!.timeValue=.125;qs.edges[0]!.timeValue=.125;qs.edges[0]!.batchSize=2;qs.edges[1]!.timeValue=0;qs.edges[1]!.batchSize=1;
qs.nodes.push({...node('q0-R','ref','Навигация без очереди',320,300),refSheetId:'q0-ref'});qs.edges.push(edge('q0-e-ref',qs.nodes[1]!.id,'q0-R',0));
qs.hierarchy={containers:[{id:'Q',title:'Процесс Q0',parentContainerId:null,memberEntityIds:[qs.nodes[1]!.id]}]};
const q0=project('fx-q0','FX-Q0 — реальная конечная DES',[qs,flatSheet('q0-ref','Контекст навигации Q0')]);valid.set('fx-q0',q0);
const noStock=clone(q0);noStock.id='fx-q0-no-stock';noStock.name='FX-Q0 — запас неизвестен, расчёт недоступен';delete noStock.sheets[0]!.nodes[0]!.stockQty;valid.set('fx-q0-no-stock',noStock);
for(const context of ['A','B']) {
 const sheets=[hSheet('shared-main','shared-second'),hSheet('shared-second','shared-main')];
 sheets.forEach((s,i)=>{s.name='Одинаковая смена';s.groups.forEach(g=>{g.title='Одинаковое имя';});s.hierarchy!.containers.forEach(c=>{c.title='Одинаковое имя';});s.stickies[0]!.text=`FX-SCOPE ${context} / лист ${i+1}`;s.nodes.find(n=>n.id==='a1')!.timeValue=(context==='A'?12:17)+i;});
 valid.set('fx-scope-'+context.toLowerCase(),project('fx-scope-'+context.toLowerCase(),`FX-SCOPE — контекст ${context}`,sheets));
}
const branches=()=>({Люди:'',Оборудование:'',Материалы:'',Методы:'',Среда:'',Измерения:''});
function loss(id: string, sheetId: string, entityId: string, title: string, ishikawa=false): LossCase8D {
 return {id,sheetId,nodeOrEdgeId:entityId,nodeTitle:title,mudaType:'Ожидание',observation:'Синтетическое наблюдение: тестовая деталь ожидает передачу.',whys:ishikawa?[]:['Тестовая передача выполняется с задержкой.','Тестовый интервал не проверен.'],rootWhyIndex:ishikawa?-1:1,rootIshikawaBranch:ishikawa?'Методы':null,ishikawa6M:{...branches(),Методы:ishikawa?'Синтетическая причина 6M: отсутствует тестовая проверка интервала.':''},d3Containment:'Зафиксировать тестовую очередь.',d5Action:'Проверить один тестовый интервал.',targetMetric:'vpp',d8Standardization:'Сохранить результат тестового сравнения.',status:'draft',linkedOptimizationAction:'custom',version:1,updatedAt:stamp};
}
const losses=clone(h);losses.id='fx-loss';losses.name='FX-LOSS — скрытые действия и исходные потоки';
losses.losses=[loss('00000000-0000-4000-8000-000000000001','h-main','a2','Действие A2'),loss('00000000-0000-4000-8000-000000000002','h-main','a2','Действие A2',true),loss('00000000-0000-4000-8000-000000000003','h-main','e-wa-2','Склад W → Группа A / партия 2'),loss('00000000-0000-4000-8000-000000000004','h-ref','h-ref_op_1','Операция 45 с')];valid.set('fx-loss',losses);
const losses30=clone(losses);losses30.id='fx-loss-30-sheets';losses30.name='FX-LOSS — ровно 30 тестовых листов';for(let i=3;i<=30;i++)losses30.sheets.push(flatSheet(`limit-${String(i).padStart(2,'0')}`,`Тестовый лист ${i}`));valid.set('fx-loss-30-sheets',losses30);
function limit(depth: number) {
 const s=flatSheet('limit-main','Граница глубины');
 s.hierarchy={containers:Array.from({length:depth},(_,i)=>({id:i===31?'L32_'+'🔧'.repeat(60):`L${String(i+1).padStart(2,'0')}`,title:i===0?'Ш'.repeat(200):'Одинаковое имя',parentContainerId:i===0?null:i===32?'L32_'+'🔧'.repeat(60):`L${String(i).padStart(2,'0')}`,memberEntityIds:i===depth-1?[s.nodes[1]!.id]:[]}))};
 return project(`fx-limit-depth-${depth}`,'FX-LIMIT — синтетическая граница',[s]);
}
const l32=limit(32);valid.set('fx-limit-depth-32',l32);

/** Literal independent expected results; never derived through the projection under test. */
export const hierarchyOracle = {
  "hierarchy": {
    "fixture": "valid/fx-h.json",
    "boundaryCuts": {
      "P": {
        "in": [
          "e-wa-1",
          "e-wa-2",
          "e-bc"
        ],
        "out": [
          "e-ab",
          "e-co"
        ]
      },
      "D": {
        "in": [
          "e-bc",
          "e-ac"
        ],
        "out": [
          "e-co"
        ]
      },
      "A": {
        "in": [
          "e-wa-1",
          "e-wa-2"
        ],
        "out": [
          "e-ab",
          "e-ac"
        ]
      },
      "C": {
        "in": [
          "e-bc",
          "e-ac"
        ],
        "out": [
          "e-co"
        ]
      }
    },
    "groupSteps": {
      "A": [
        "a1",
        "a2"
      ],
      "B": [
        "b1"
      ],
      "C": [
        "c1",
        "c2"
      ]
    },
    "dependencies": {
      "A": [
        {
          "fromStepId": "a1",
          "toStepId": "a2",
          "source": "explicit"
        }
      ],
      "C": [],
      "C_implicit_variant": [
        {
          "fromStepId": "c1",
          "toStepId": "c2",
          "source": "implicit"
        }
      ]
    },
    "rootVisibleEdges": [
      "e-wa-1",
      "e-wa-2",
      "e-ab",
      "e-bc",
      "e-co"
    ],
    "rootInternalEdges": [
      "e-ac"
    ],
    "navigationEdges": [
      "e-ref"
    ],
    "parallelParameters": [
      {
        "id": "e-wa-1",
        "timeValue": 2,
        "batchSize": 1,
        "bufferCapacity": 8
      },
      {
        "id": "e-wa-2",
        "timeValue": 3,
        "batchSize": 2,
        "bufferCapacity": 6
      }
    ],
    "note": "All expected edge sets above were specified independently; no projection helper used to derive the oracle."
  },
  "cascade": {
    "soleExclude": {
      "fixture": "valid/fx-cascade-sole.json",
      "intent": {
        "kind": "replace_membership",
        "containerId": "D",
        "memberEntityIds": []
      },
      "dissolveIds": [
        "D",
        "C",
        "P"
      ],
      "patchKind": "remove"
    },
    "survivorExclude": {
      "fixture": "valid/fx-cascade-survivor.json",
      "intent": {
        "kind": "replace_membership",
        "containerId": "D",
        "memberEntityIds": []
      },
      "dissolveIds": [
        "D",
        "C"
      ],
      "patchKind": "set",
      "remaining": [
        {
          "id": "P",
          "parentContainerId": null,
          "memberEntityIds": [
            "B"
          ]
        }
      ]
    },
    "reparentOutsideC": {
      "fixture": "valid/fx-cascade-survivor.json",
      "intent": {
        "kind": "reparent",
        "containerId": "D",
        "parentContainerId": null
      },
      "dissolveIds": [
        "C"
      ],
      "patchKind": "set",
      "remaining": [
        {
          "id": "P",
          "parentContainerId": null,
          "memberEntityIds": [
            "B"
          ]
        },
        {
          "id": "D",
          "parentContainerId": null,
          "memberEntityIds": [
            "A"
          ]
        }
      ]
    },
    "explicitDissolve": {
      "fixture": "valid/fx-cascade-survivor.json",
      "intent": {
        "kind": "dissolve",
        "containerId": "D"
      },
      "dissolveIds": [
        "D"
      ],
      "patchKind": "set",
      "remaining": [
        {
          "id": "P",
          "parentContainerId": null,
          "memberEntityIds": [
            "B"
          ]
        },
        {
          "id": "C",
          "parentContainerId": "P",
          "memberEntityIds": [
            "A"
          ]
        }
      ]
    }
  },
  "physicalDelete": [
    {
      "fixture": "fx-cascade-sole",
      "ids": [
        "A"
      ],
      "deletedIds": [
        "A",
        "a1",
        "a2",
        "e-wa",
        "e-ab"
      ],
      "dissolveIds": [
        "D",
        "C",
        "P"
      ]
    },
    {
      "fixture": "fx-cascade-survivor",
      "ids": [
        "A"
      ],
      "deletedIds": [
        "A",
        "a1",
        "a2",
        "e-wa",
        "e-ab"
      ],
      "dissolveIds": [
        "D",
        "C"
      ]
    },
    {
      "fixture": "fx-cascade-survivor",
      "ids": [
        "A",
        "B"
      ],
      "deletedIds": [
        "A",
        "B",
        "a1",
        "a2",
        "b1",
        "e-wa",
        "e-ab",
        "e-bo"
      ],
      "dissolveIds": [
        "D",
        "C",
        "P"
      ]
    }
  ],
  "q0": {
    "fixture": "valid/fx-q0.json",
    "patternSource": "frontend/e2e/buffer-playback.spec.ts fractionalProject()",
    "historySource": "Actual analyzeSheet current engine, never part of imported project JSON",
    "numericEdgeIds": [
      "q0-main_edge_1",
      "q0-main_edge_2"
    ],
    "excludedNavigationEdge": "q0-e-ref",
    "stockQty": 5,
    "batchSizes": [
      2,
      1
    ],
    "operationSec": 0.125,
    "transportSec": [
      0.125,
      0
    ],
    "expectedRawOutput": 4,
    "expectedGoodOutput": 4,
    "horizonSec": 1200,
    "eventTimes": [
      0,
      0.125,
      0.25,
      0.375,
      0.5,
      0.625
    ],
    "simultaneousEventTimes": [
      {
        "timeSec": 0,
        "changes": 6
      },
      {
        "timeSec": 0.125,
        "changes": 3
      },
      {
        "timeSec": 0.25,
        "changes": 5
      },
      {
        "timeSec": 0.375,
        "changes": 4
      },
      {
        "timeSec": 0.5,
        "changes": 4
      },
      {
        "timeSec": 0.625,
        "changes": 3
      }
    ],
    "historySha256": "164ca960c4ff115b334d578bec5ed9e1a9a47bd1ad4bfe3ea47b1fdd25a97b54",
    "expectedPostZeroState": [
      {
        "edgeId": "q0-main_edge_1",
        "readyQty": 3,
        "inTransitQty": 2,
        "receivedQty": 0
      },
      {
        "edgeId": "q0-main_edge_2",
        "readyQty": 0,
        "inTransitQty": 0,
        "receivedQty": 0
      }
    ],
    "zeroSemantics": "Right-continuous after all t=0 events; not history.initial",
    "snapshots": [
      {
        "timeSec": 0,
        "states": [
          {
            "edgeId": "q0-main_edge_1",
            "readyQty": 3,
            "inTransitQty": 2,
            "receivedQty": 0
          },
          {
            "edgeId": "q0-main_edge_2",
            "readyQty": 0,
            "inTransitQty": 0,
            "receivedQty": 0
          }
        ]
      },
      {
        "timeSec": 0.125,
        "states": [
          {
            "edgeId": "q0-main_edge_1",
            "readyQty": 1,
            "inTransitQty": 2,
            "receivedQty": 1
          },
          {
            "edgeId": "q0-main_edge_2",
            "readyQty": 0,
            "inTransitQty": 0,
            "receivedQty": 0
          }
        ]
      },
      {
        "timeSec": 0.25,
        "states": [
          {
            "edgeId": "q0-main_edge_1",
            "readyQty": 1,
            "inTransitQty": 0,
            "receivedQty": 2
          },
          {
            "edgeId": "q0-main_edge_2",
            "readyQty": 0,
            "inTransitQty": 0,
            "receivedQty": 0
          }
        ]
      },
      {
        "timeSec": 0.375,
        "states": [
          {
            "edgeId": "q0-main_edge_1",
            "readyQty": 1,
            "inTransitQty": 0,
            "receivedQty": 1
          },
          {
            "edgeId": "q0-main_edge_2",
            "readyQty": 0,
            "inTransitQty": 0,
            "receivedQty": 0
          }
        ]
      },
      {
        "timeSec": 1200,
        "states": [
          {
            "edgeId": "q0-main_edge_1",
            "readyQty": 1,
            "inTransitQty": 0,
            "receivedQty": 0
          },
          {
            "edgeId": "q0-main_edge_2",
            "readyQty": 0,
            "inTransitQty": 0,
            "receivedQty": 0
          }
        ]
      }
    ]
  }
} as const;

export function hierarchyProject(name: string): ProjectDocument {
  const fixture = valid.get(name);
  if (!fixture) throw new Error(`Unknown synthetic E2E fixture: ${name}`);
  return structuredClone(fixture);
}
/** Canonical UTF8 budget specimen, each note stays below10000 characters. */
export function canonicalBudgetProject(targetBytes: number): ProjectDocument {
  const p = hierarchyProject('fx-flat'); p.name = 'Synthetic canonical UTF8 boundary';
  const notes = p.sheets[0]!.stickies; notes.length = 0;
  const bytes = () => Buffer.byteLength(JSON.stringify(p), 'utf8');
  for (let i = 0; bytes() < targetBytes; i++) {
    const note = { id: `budget-${i}`, x: 0, y: 0, text: '' }; notes.push(note);
    const remaining = targetBytes - bytes();
    if (remaining < 0) throw new Error('Target too small for next canonical note');
    note.text = remaining > 10000 ? 'Ж'.repeat(5000) : 'x'.repeat(remaining);
  }
  if (bytes() !== targetBytes) throw new Error('Canonical fixture size mismatch');
  return p;
}
