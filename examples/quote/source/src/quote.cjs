'use strict';

const { readFileSync } = require('node:fs');
const { subtotal } = require('./lines.cjs');

const { items, shipping } = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify({ total: subtotal(items) + shipping }) + '\n');
