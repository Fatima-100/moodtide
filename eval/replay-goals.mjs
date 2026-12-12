// One JSON array of exposure-time snapshots. Never reconstruct features from later history.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRankerModel, scoreLearned } from '../moodtide-backend/server/src/ranker.js';
const input = readFileSync(process.argv[2], 'utf8');
const rows = JSON.parse(input);
const ids = new Set();
const data = rows.filter(r => {
  if (!r.id || !Number.isFinite(Date.parse(r.at)) || !Array.isArray(r.candidates)) throw Error('Invalid snapshot');
  if (ids.has(r.id)) throw Error('Duplicate exposure');
  ids.add(r.id);
  return r.impressed && !r.playback_failed && ['completed','liked','skip','quick_skip'].includes(r.outcome);
}).sort((a,b) => Date.parse(a.at)-Date.parse(b.at));
const cut = Math.floor(data.length * 0.8);
const positives = data.slice(cut).filter(r => ['completed','liked'].includes(r.outcome));
const model = loadRankerModel();
const scores = {popularity:c=>c.popularity, weighted:c=>c.baseline, goal_v1:c=>c.goal_score};
if (model && process.argv.includes('--shadow')) scores.logistic_shadow = c=>scoreLearned(c.features,model);
const report = {sha256:createHash('sha256').update(input).digest('hex'), simulated:rows.some(r=>r.simulated!==false),
  excluded:rows.length-data.length, train:cut, test:data.length-cut, positives:positives.length,
  candidate_recall:positives.length ? positives.filter(r=>r.candidates.some(c=>c.id===r.song)).length/positives.length : null};
for (const [key,score] of Object.entries(scores)) {
  let hits=0, gain=0;
  for (const r of positives) {
    if (r.candidates.some(c=>!Number.isFinite(score(c)))) throw Error('Missing score for '+key);
    const rank = [...r.candidates].sort((a,b)=>score(b)-score(a)||a.id.localeCompare(b.id)).slice(0,10).findIndex(c=>c.id===r.song);
    if (rank>=0) { hits++; gain+=1/Math.log2(rank+2); }
  }
  report[key] = positives.length ? {recall10:hits/positives.length,ndcg10:gain/positives.length} : null;
}
console.log(JSON.stringify(report,null,2));
