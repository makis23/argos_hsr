// packages/types/scripts/postbuild.js
const fs = require('fs');
const path = require('path');

fs.writeFileSync(
  path.join(__dirname, '../dist/cjs/package.json'),
  JSON.stringify({ type: 'commonjs' }, null, 2) + '\n'
);
fs.writeFileSync(
  path.join(__dirname, '../dist/esm/package.json'),
  JSON.stringify({ type: 'module' }, null, 2) + '\n'
);
