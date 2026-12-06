import {describe,expect,it} from 'vitest';
import {canonicalJsonBytes} from './canonicalJsonBytes';

// Golden byte lengths from CPython's json.loads(JSON.stringify(value)), then
// json.dumps(value, ensure_ascii=False, default=str, allow_nan=False).encode('utf-8').
// Do not derive these expectations with the production size helper.
describe('backend canonical JSON byte length',()=>{
 it.each([
  {name:'null',value:null,bytes:4},
  {name:'empty object',value:{},bytes:2},
  {name:'empty array',value:[],bytes:2},
  {name:'nested separators',value:{a:[1,2],b:{x:true}},bytes:31},
  {name:'multibyte and surrogate pair',value:'я 😀',bytes:9},
  {name:'quoted slash and controls',value:'"\\\b\t\n\f\r\x00\x1f',bytes:28},
  {name:'Unicode line separators',value:'\u2028\u2029',bytes:8},
  {name:'punctuation inside text',value:'é / :,',bytes:9},
  {name:'escaped keys and nested exponent',value:{'я"\\':'😀\n\x00:,',n:1e-7},bytes:40},
  {name:'literal backslash-u text',value:'\\ud800',bytes:9},
  {name:'negative zero on JSON wire',value:-0,bytes:1},
  {name:'nonfinite value on JSON wire',value:Infinity,bytes:4},
  {name:'integer wire at exponent 20',value:1e20,bytes:21},
  {name:'large integer wire retains its digits',value:1000000000000000100,bytes:19},
  {name:'negative exponent padding',value:1e-7,bytes:5},
  {name:'decimal to exponent at minus six',value:0.000001,bytes:5},
  {name:'decimal to exponent at minus five',value:0.00001,bytes:5},
  {name:'decimal notation at minus four',value:0.0001,bytes:6},
  {name:'fractional coefficient',value:1.23e-6,bytes:8},
  {name:'negative fractional coefficient',value:-1.25e-7,bytes:9},
  {name:'positive exponent',value:1e21,bytes:5},
  {name:'positive fractional coefficient',value:1.23e21,bytes:8},
  {name:'three digit exponent',value:1e100,bytes:6},
  {name:'smallest subnormal',value:Number.MIN_VALUE,bytes:6},
  {name:'largest finite double',value:Number.MAX_VALUE,bytes:23},
  {name:'long decimal becomes exponent',value:1.2345678901234568e-5,bytes:22},
  {name:'decimal immediately below notation boundary',value:0.00009999999999999999,bytes:21},
 ])('measures $name as the parsed backend wire',({value,bytes})=>{
  expect(canonicalJsonBytes(value)).toBe(bytes);
 });
 it.each(['\ud800','\udfff'])('rejects a lone surrogate that Python cannot encode as UTF-8',value=>{
  expect(()=>canonicalJsonBytes({text:value})).toThrow(/UTF-8/);
 });
 it('measures the JSON wire without altering the supplied document',()=>{
  const source={coordinates:[1e-7,0.000001],text:'я 😀 "\\\n:,',unset:undefined};
  const before=structuredClone(source);
  canonicalJsonBytes(source);
  expect(source).toEqual(before);
 });
});
