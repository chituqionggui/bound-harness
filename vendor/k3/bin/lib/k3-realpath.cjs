'use strict';
// B1-K3 only. No lexical/permission-error fallback and no global fs mutation.
const fs = require('node:fs');
function realpathForContainment(value) {
  return process.platform === 'win32'
    ? fs.realpathSync.native(value)
    : fs.realpathSync(value);
}
module.exports = { realpathForContainment };
