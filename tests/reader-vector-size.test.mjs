import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as reader from '../qianmu-reader.js';
import {storyboardFunctionSource as section} from './helpers/storyboard-form-fixture.mjs';
import {coreadVectorSpace,normalizeVectorSize,parseVectorSize,renderVectorSizeView,vectorSizeForModel} from '../features/reader/qianmu-reader-vector-size.js';

const plain=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
function fixture(m){
  const store={rec:null},sent=[];
  const c=vm.createContext({reader,coreadVectorSpace,normalizeVectorSize,vectorSizeForModel,isPlainObject:plain,uniqueClean:a=>[...new Set(a)],uid:()=>'p1',
    readerDialog:{bucket:'b',slices:[{id:'s',summary:'记忆'}]},coreadVecCache:null,coreadVectorStates:new Map(),rerenderMoreIfOpen(){},saveSettings(){},toast(){},
    promptInput:async()=>'预设',coreadMemory:()=>m,
    blobStore:{getReaderVectors:async()=>store.rec,putReaderVectors:async(_,rec)=>{store.rec=structuredClone(rec);}},
    coreadEmbed:async(texts,mem)=>{sent.push(mem.vectorDimensions);return texts.map(()=>Array(mem.vectorDimensions||1024).fill(1));}});
  vm.runInContext(['coreadSliceFingerprint','coreadVectorItems','coreadEnsureVectors','coreadVectorSpaceChanged','coreadSetMemModel','coreadSaveMemProfile','coreadLoadMemProfile'].map(section).join('\n'),c);
  return {c,store,sent};
}

test('维度不合格当默认，手填不合格能认出来',()=>{
  for(const bad of [undefined,'',-1,1.5,8193,'abc'])assert.equal(normalizeVectorSize(bad),0);
  assert.equal(normalizeVectorSize('768'),768);assert.equal(parseVectorSize(' 512 '),512);assert.equal(parseVectorSize('0'),null);
});
test('默认维度与指定同一维度算同一份，别的维度分开',()=>{
  const at=vectorDimensions=>coreadVectorSpace({vectorModel:'text-embedding-v4',vectorDimensions});
  assert.equal(at(0),'text-embedding-v4');assert.equal(at(1024),at(0));assert.notEqual(at(512),at(0));
});
test('下拉按型号给选项，手填过的维度也列出并选中',()=>{
  const known=renderVectorSizeView({model:'text-embedding-v4',size:512});
  assert.match(known,/默认（1024）/);assert.match(known,/value="512" selected/);assert.match(known,/手动填写…/);
  assert.match(renderVectorSizeView({model:'自建模型',size:333}),/value="333" selected/);
});
test('换维度会重算，换回同一维度不重算',async()=>{
  const m={vectorModel:'text-embedding-v4',vectorDimensions:0},{c,store,sent}=fixture(m);
  await c.coreadEnsureVectors(m);assert.equal(c.coreadVectorStates.get('s').state,'synced');
  m.vectorDimensions=1024;c.coreadVectorSpaceChanged();await c.coreadEnsureVectors(m);assert.deepEqual(sent,[0]);
  m.vectorDimensions=512;c.coreadVectorSpaceChanged();assert.equal(c.coreadVectorStates.size,0);
  const cache=await c.coreadEnsureVectors(m);assert.deepEqual(sent,[0,512]);assert.equal(cache.vecs.s.length,512);assert.equal(store.rec.model,'text-embedding-v4@512');
});
test('换模型时不支持的维度回到默认，支持的留着',()=>{
  const m={vectorModel:'text-embedding-v4',vectorDimensions:512},{c}=fixture(m);
  c.coreadSetMemModel(m,'vector','text-embedding-v3');assert.equal(m.vectorDimensions,512);
  c.coreadSetMemModel(m,'vector','别的模型');assert.equal(m.vectorDimensions,0);
  m.vectorDimensions=300;c.coreadSetMemModel(m,'rerank','重排');assert.equal(m.vectorDimensions,300);
});
test('预设连同维度一起存取',async()=>{
  const m={vectorModel:'text-embedding-v4',vectorDimensions:256,vectorApiUrl:'u',vectorApiKey:'k',vectorProfiles:[]},{c}=fixture(m);
  await c.coreadSaveMemProfile('vector');assert.equal(m.vectorProfiles[0].dimensions,256);
  m.vectorDimensions=0;c.coreadLoadMemProfile('vector','p1');assert.equal(m.vectorDimensions,256);
});
