'use strict';
// Historical JSON-format unit fixtures exercise the original controller gates after admission.
// The actual production entry refuses new schema 1 execution. Test that separately.
const migration=require('../core/migration.cjs');
function dispatch(controller){
 const check=migration.check;
 try{migration.check=()=>{};return controller.main()}finally{migration.check=check}
}
module.exports={dispatch};