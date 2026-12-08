'use strict';
function check(command,schema){
 if(schema===1&&!['inspect','status','stop'].includes(command)){
  throw Error('Legacy batch is read-only in this controller. Preserve the original and initialize a separately approved schema 2 workspace.');
 }
 if(![1,2].includes(schema))throw Error('Unsupported config schema');
}
module.exports={check};