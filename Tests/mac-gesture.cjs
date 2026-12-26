// Replay native commands from the Swift test executable when available.
// Direct Node runs explicitly use only the specified command fixtures.
'use strict'
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const binary=process.env.CAT_GESTURE_BIN
function commands(events,fixture){
  assert.equal(events.length,fixture.length)
  if (!binary) return fixture
  const response=execFileSync(binary,['--gesture-trace'],{input:JSON.stringify(events),encoding:'utf8'})
  const actual=JSON.parse(response)
  assert.deepEqual(actual,fixture)
  return actual
}
const label=binary?'macOS Swift DesktopGesture':'renderer fixtures (Swift not run)'
function boundaries(){
 const packets=[
  ['left',20,true,1,'pointer','left'],
  ['',24,true,1.219,'pointer',''],
  ['',24,true,1.22,'pointer','hold'],
  ['',27,false,1.26,'pointer','release'],
  ['left',20,true,2,'ball',''],
  ['',24,true,2.3,'pointer',''],
  ['',24,false,2.32,'pointer','tap'],
  ['left',20,true,3,'tail',''],
  ['',24.01,true,3.1,'pointer','dragTail'],
  ['cancel',24.01,false,3.2,'pointer','cancel'],
  ['left',30,true,4,'pointer','left',false],
  ['',60,true,5,'pointer',''],
  ['',60,false,6,'pointer','']
 ]
 commands(packets.map(([action,x,down,now,hit,,allowDrag=true])=>({action,x,y:100,down,now,hit,allowDrag})),packets.map(r=>r[5]))
 console.log('Input source:',label)
}
module.exports={commands,boundaries,label}
