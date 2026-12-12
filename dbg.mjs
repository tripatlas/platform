import { readFileSync } from 'node:fs';
import { migrateLegacy } from './packages/shared/dist/migrate/index.js';
import { parseImport } from './packages/shared/dist/parser/index.js';

const raw = JSON.parse(readFileSync('apps/web/src/data/fixtures/reference-sample.json', 'utf8'));
const trip = migrateLegacy(raw, { travelers: 3, title: '合成样例', year: 2031 });
const res = parseImport(JSON.stringify(trip));
console.log('issues', res.issues.length);
for (const i of res.issues) console.log(i.level, i.code, i.location?.path, String(i.message).slice(0, 70));
console.log('places', trip.places.length, 'ratings', Object.keys(trip.ratings).length, 'segments', trip.segments.length);
